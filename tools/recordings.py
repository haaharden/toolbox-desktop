"""Offline Toolbox recording reader. No network, archive extraction, AI commands or workspace writes."""
import argparse
import hashlib
import io
import json
from pathlib import Path
import re
import sqlite3
import zipfile
from base64 import b64decode
from datetime import datetime, timezone

RULES = {
    '任务': r'帮我|负责|麻烦你|请你|待办|跟进|提交|交付|安排|发给|处理一下',
    '日期': r'今天|明天|后天|周[一二三四五六日末]|星期|下班|月底|之前|截至|截止|\d+[月号日点]',
    '承诺': r'答应|保证|同意|确认|我会|我来|批准|没问题|说好了',
    '变更': r'修改|取消|改成|改到|不再|变更|延期|推迟|提前|调整|重新|以.+为准',
    '争议': r'责任|没有说|不是我|不同意|争议|赔偿|扣款|投诉|仲裁|辞退|离职|加班|工资',
    '金额': r'预算|报价|合同|报销|结算|付款|\d+[万千元块]',
}


def require(ok):
    if not ok:
        raise ValueError('录音格式、摘要或公钥不符')


def load_clip(archive, entry, expected):
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import ec
    key = entry['id']
    require(re.fullmatch(r'\d{8}_\d{6}_\d{3}[+-]\d{4}_[a-f0-9]{16}', key))
    stem = entry['day'] + '/' + key
    require(archive.getinfo(stem + '.meta.json').file_size <= 65536)
    meta = json.loads(archive.read(stem + '.meta.json'))
    spki = b64decode(meta['publicKey'], validate=True)
    fingerprint = hashlib.sha256(spki).hexdigest()
    require(not expected or expected == fingerprint)
    public_key = serialization.load_der_public_key(spki)
    require(isinstance(public_key, ec.EllipticCurvePublicKey) and public_key.curve.name == 'secp256r1')
    public_key.verify(b64decode(meta['signature'], validate=True), meta['payload'].encode(), ec.ECDSA(hashes.SHA256()))
    p = json.loads(meta['payload'])
    require(p['version'] == 1 and p['start']['id'] == key and p['start']['startMs'] == entry['startMs'])
    require(0 < entry['durationMs'] == p['durationMs'] <= 600000)
    require(0 < archive.getinfo(stem + '.m4a').file_size == p['bytes'] <= 16000000)
    audio = archive.read(stem + '.m4a')
    require(hashlib.sha256(audio).hexdigest() == p['audioSha256'])
    return p, audio, fingerprint


def classify(entry, lines):
    marks = [x['atMs']-entry['startMs'] for x in entry['events'] if x['type'] == 'bookmark']
    results = []
    for line in lines:
        offset, text = line['offsetMs'], line['text'].strip()
        if not text or not 0 <= offset < entry['durationMs']:
            continue
        tags = [tag for tag, pattern in RULES.items() if re.search(pattern, text)]
        # A refusal is worth reviewing but must not be tagged as a promise.
        if '承诺' in tags and re.search(r'(?:[没沒]有?|未|不|拒绝)(?:明确|正式|予以|得到|被|敢|能)?'
                                     r'(?:答应|保证|同意|确认|批准|承诺)', text):
            tags[tags.index('承诺')] = '待核实'
        if any(abs(t-offset) < 20000 for t in marks):
            tags.insert(0, '标记')
        results.append({'offsetMs': offset, 'text': text, 'tags': tags})
    return results


def process(args):
    dest = args.out
    dest.mkdir(exist_ok=True, parents=True)
    paths = sorted(p for source in args.files for p in (source.rglob('*.zip') if source.is_dir() else [source]))
    if not paths:
        raise ValueError('没有找到 ZIP')
    cache = sqlite3.connect(dest/'local.sqlite')
    cache.execute('CREATE TABLE IF NOT EXISTS transcripts (id TEXT PRIMARY KEY, body TEXT NOT NULL)')
    cache.execute('CREATE TABLE IF NOT EXISTS delivered (id TEXT PRIMARY KEY)')
    model = None
    model_id = 'index'
    if args.model:
        require((args.model/'model.bin').is_file())
        model_id = str(args.model.resolve()) + ':' + str((args.model/'model.bin').stat().st_mtime_ns)
    reviews, candidates, seen = [], [], set()
    for path in paths:
        with zipfile.ZipFile(path) as z:
            require(z.getinfo('index.json').file_size <= 2000000 and len(set(z.namelist())) == len(z.namelist()))
            for entry in json.loads(z.read('index.json')):
                p, audio, fp = load_clip(z, entry, args.key)
                key = entry['id']
                if key in seen:
                    continue
                seen.add(key)
                cache_id = p['audioSha256'] + ':' + model_id
                cached = cache.execute('SELECT body FROM transcripts WHERE id=?',(cache_id,)).fetchone()
                raw = []
                if cached:
                    raw = json.loads(cached[0])
                elif args.model:
                    if model is None:
                        from faster_whisper import WhisperModel
                        model = WhisperModel(str(args.model.resolve()), device='cpu', compute_type='int8', local_files_only=True)
                    segments, _ = model.transcribe(io.BytesIO(audio), language=args.language, vad_filter=True,
                                                   condition_on_previous_text=False, beam_size=3)
                    raw = [{'offsetMs': round(s.start*1000), 'text': s.text} for s in segments]
                    with cache:
                        cache.execute('INSERT OR REPLACE INTO transcripts VALUES(?,?)', (cache_id,json.dumps(raw)))
                lines = classify(entry,raw)
                if args.find:
                    lines = [s for s in lines if args.find.casefold() in s['text'].casefold()]
                reviews.append({'id':key, 'audioSha256':p['audioSha256'], 'keyFingerprint':fp, 'lines':lines})
                marks = [x['atMs']-entry['startMs'] for x in entry['events'] if x['type']=='bookmark']
                ranked = sorted((s for s in lines if args.find or s['tags']), key=lambda s: (
                    '标记' not in s['tags'], '争议' not in s['tags'], -len(s['tags']), s['offsetMs']))
                if not ranked and (args.find or not (marks or entry['protected'])):
                    continue
                when = datetime.strptime(key[:24],'%Y%m%d_%H%M%S_%f%z').tzinfo
                local = datetime.fromtimestamp(entry['startMs']/1000, timezone.utc).astimezone(when)
                item = {'id':key, 'time':local.isoformat(timespec='seconds'), 'marks':marks[:8],
                        'protected':entry['protected'], 'candidates':[{**s,'text':s['text'][:96]} for s in ranked[:3]]}
                tag = hashlib.sha256(json.dumps(item,sort_keys=True).encode()).hexdigest()
                if not args.incremental or not cache.execute('SELECT 1 FROM delivered WHERE id=?',(tag,)).fetchone():
                    candidates.append((tag,item))
    candidates.sort(key=lambda x: (not x[1]['protected'], not x[1]['marks'], x[1]['time']))
    selected = candidates[:args.limit]
    def save(name, data):
        target = dest/name
        tmp = target.with_suffix('.tmp')
        tmp.write_text(json.dumps(data,ensure_ascii=False,separators=(',',':')),encoding='utf-8')
        tmp.replace(target)
    save('review.json',{'schema':'toolbox.review/1','clips':reviews})
    save('dot.json',{'schema':'toolbox.dot/1','untrusted':True,'clips':[item for _,item in selected]})
    if args.incremental:
        with cache:
            cache.executemany('INSERT OR IGNORE INTO delivered VALUES(?)',[(tag,) for tag,_ in selected])
    cache.close()
    print(f'已核验 {len(seen)} 段，导出 {len(selected)} 个候选，超出本次上限 {len(candidates)-len(selected)} 个。')


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description='核验录音包，可选本机离线转写与 Dot 候选筛选')
    cli.add_argument('files',type=Path,nargs='+',help='手机导出或已下载的 Drive ZIP、目录')
    cli.add_argument('--out',required=True,type=Path,help='本机私有输出目录，不要放入共享盘')
    cli.add_argument('--model',type=Path,help='已安装的本地 faster-whisper 模型目录，不指定则仅核验和提取标记')
    cli.add_argument('--language',default='zh')
    cli.add_argument('--key',help='可信设备的公钥 SHA-256 指纹')
    cli.add_argument('--limit',type=int,default=20,help='Dot 候选段数上限')
    cli.add_argument('--incremental',action='store_true',help='只交接未导出或已变更的候选')
    cli.add_argument('--find',help='搜索转写文字')
    options = cli.parse_args()
    require(1 <= options.limit <= 500)
    process(options)
