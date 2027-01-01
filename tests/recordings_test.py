"""Run with python -B tests/recordings_test.py; no model, account or audio needed."""
import base64
import hashlib
import json
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest
from zipfile import ZipFile, ZIP_DEFLATED
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives import hashes, serialization

sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'tools'))
import recordings


class RecordingTest(unittest.TestCase):
    def test_classify(self):
        e = dict(startMs=500,durationMs=40000,events=[dict(type='bookmark',atMs=1200)])
        matches = recordings.classify(e,[dict(offsetMs=0,text='我同意修改报价，周五之前发给你'),
                                        dict(offsetMs=21000,text='天气不错')])
        self.assertEqual(matches[0]['tags'],['标记','任务','日期','承诺','变更','金额'])
        self.assertFalse(matches[1]['tags'])

    def test_negated_commitment_stays_a_candidate(self):
        e = dict(startMs=0, durationMs=10000, events=[])
        for text in ['没有同意承担延期责任', '付款尚未批准', '負款還沒有批准', '不同意']:
            tags = recordings.classify(e, [dict(offsetMs=1, text=text)])[0]['tags']
            self.assertIn('待核实', tags)
            self.assertNotIn('承诺', tags)

    def test_signed_package_and_incremental_handoff(self):
        pair = ec.generate_private_key(ec.SECP256R1())
        pub = pair.public_key().public_bytes(serialization.Encoding.DER,serialization.PublicFormat.SubjectPublicKeyInfo)
        audio = b'not real audio'
        key = '20261228_090000_000+0800_0123456789abcdef'
        record = dict(id=key, day='2026-12-28', startMs=1798419600000, durationMs=1024, protected=True, events=[])
        payload = json.dumps(dict(start=record, durationMs=1024, version=1, bytes=len(audio),
                                  audioSha256=hashlib.sha256(audio).hexdigest()))
        sig = pair.sign(payload.encode(), ec.ECDSA(hashes.SHA256()))
        data = dict(payload=payload, publicKey=base64.b64encode(pub).decode(), signature=base64.b64encode(sig).decode())
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            source = folder/'test.zip'
            with ZipFile(source,'w',compression=ZIP_DEFLATED) as archive:
                archive.writestr('index.json',json.dumps([record]))
                archive.writestr('2026-12-28/'+key+'.meta.json',json.dumps(data))
                archive.writestr('2026-12-28/'+key+'.m4a',audio)
            args = SimpleNamespace(files=[source],out=folder,model=None,find=None,limit=1,incremental=True,key=None)
            for expected in [1,0]:
                recordings.process(args)
                index = json.loads((folder/'dot.json').read_text(encoding='utf-8'))
                self.assertEqual(len(index['clips']),expected)
            with ZipFile(source) as archive:
                with self.assertRaises(ValueError):
                    recordings.load_clip(archive,record,'0'*64)


if __name__ == '__main__':
    unittest.main()
