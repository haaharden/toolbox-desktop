"""Package one explicitly selected local document for the Toolbox reader."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import uuid


def plain(path, directory=False):
    path = path.absolute()
    if path.resolve(strict=True) != path or any(p.is_symlink() or getattr(p, 'is_junction', lambda: False)() for p in (path, *path.parents)):
        raise ValueError('不接受链接或重定向')
    if not (path.is_dir() if directory else path.is_file() and path.stat().st_nlink == 1):
        raise ValueError('请选择普通文件或目录')
    return path


def package(root, source, title, doc, edition, category, origin, tags):
    if not re.fullmatch(r'[A-Za-z0-9_-]{1,96}', doc) or edition < 1 or not title.strip():
        raise ValueError('请指定稳定的文档 ID、版本与标题')
    if category not in ('书籍','小说','文章') or (origin and not re.fullmatch(r'https://[A-Za-z0-9.-]+/[^?#]*',origin)):
        raise ValueError('请核对分类和无凭据的公开来源')
    base = plain(root, True)
    if base.name != '投递' or not (base.parent / 'delivery-enabled').is_file():
        raise ValueError('请先在阅读中启用专用投递目录')
    target = plain(base / category, True)
    paths = sorted(plain(source, True).glob('*.md')) if source.is_dir() else [source]
    if not 1 <= len(paths) <= 500:
        raise ValueError('分章目录需要 1 至 500 份 Markdown 文件')
    ext = paths[0].suffix.lower()
    if ext not in ('.md','.txt','.epub') or sum(plain(p).stat().st_size for p in paths) > 24*1024*1024:
        raise ValueError('文件类型或大小超出范围')
    content = b'\n\n'.join(p.read_bytes() for p in paths)
    pictures = {}
    if ext == '.md':
        text = content.decode('utf-8-sig')
        for key in set(re.findall(r'!\[[^\]]*\]\(([^)]+)\)',text)):
            if not re.fullmatch(r'[-_a-zA-Z0-9]{1,96}[.](png|jpg|jpeg|webp)',key):
                raise ValueError('图片限同目录普通文件，使用英文文件名')
            p = plain(paths[0].parent / key)
            if len(pictures)>=48 or p.stat().st_size>4*1024*1024 or sum(map(len,pictures.values()))+p.stat().st_size+len(content)>24*1024*1024:
                raise ValueError('配图超出范围')
            pictures[key]=p.read_bytes()
    name = uuid.uuid4().hex
    staging = target / (name+'.part')
    staging.mkdir(mode=0o700)
    body = 'body'+ext
    manifest = dict(documentId=doc, edition=edition, title=title, source=origin, category=category, tags=tags,
                    file=body, sha256=hashlib.sha256(content).hexdigest(),
                    images={k:hashlib.sha256(b).hexdigest() for k,b in pictures.items()})
    for key, data in {body:content, **pictures}.items():
        with (staging/key).open('xb') as f:
            f.write(data)
            f.flush()
            os.fsync(f.fileno())
    (staging/'manifest.json').write_text(json.dumps(manifest,ensure_ascii=False),encoding='utf8')
    staging.rename(target / (name+'.ready'))
    print('已放入投递目录，等待 Toolbox 核验。', doc, edition)


if __name__ == '__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('root',type=Path)
    parser.add_argument('source',type=Path)
    parser.add_argument('--title',required=True)
    parser.add_argument('--doc',required=True)
    parser.add_argument('--edition',type=int,default=1)
    parser.add_argument('--category',choices=['书籍','小说','文章'],required=True)
    parser.add_argument('--origin',default='')
    parser.add_argument('--tags',nargs='*',default=[])
    package(**vars(parser.parse_args()))
