import test from 'node:test';
import assert from 'node:assert/strict';
import { unzipSync, strFromU8 } from 'fflate';
import { createImageBundle, decodeImageData, handoffFilename, imageLocation, imageSummary } from '../src/core/image-handoff.ts';
const local = { number: 1, label: '横图', source: 'img/a.png', kind: 'local', dataUrl: 'data:image/png;base64,AQID' };

test('bundle is a readable ZIP with exact image bytes, ordered guide and explicit omissions', () => {
  const result = createImageBundle([local, { ...local, number: 2 }, { number: 3, label: '外链', source: 'https://example.com/image.png?secret=opaque', kind: 'remote' }], '验收稿');
  const files = unzipSync(result.bytes);
  assert.equal(result.exported, 1); assert.equal(result.pending, 1);
  assert.deepEqual(files['images/01-横图.png'], new Uint8Array([1,2,3]));
  const guide = strFromU8(files['补图清单.md']);
  assert.match(guide, /图片 1[\s\S]*图片 2[\s\S]*图片 3/);
  assert.match(guide, /未导出/); assert.match(guide, /不代表图片已上传/);
  assert.equal(guide.includes('secret='), false);
});

test('invalid data cannot silently disappear from exported guide', () => {
  const result = createImageBundle([{ ...local, dataUrl: 'data:image/png;base64,@@@' }], '稿');
  assert.equal(result.exported, 0); assert.equal(result.pending, 1);
  assert.match(strFromU8(unzipSync(result.bytes)['补图清单.md']), /未导出/);
  assert.throws(() => decodeImageData('data:image/svg+xml;base64,PHN2Zz4='));
  assert.throws(() => decodeImageData('data:image/png;base64,'));
});

test('host classification and wording do not claim upload or trust lookalike domains', () => {
  assert.equal(imageLocation('https://mmbiz.qpic.cn.attacker.example/a'), 'remote');
  assert.equal(imageLocation('app://local/image.png'), 'temporary');
  assert.equal(imageSummary([local]), '1 张图片 · 待微信确认');
  assert.equal(imageSummary([{ ...local, issue: 'missing' }]), '1 张图片 · 1 张需处理');
});

test('export filenames stay within the ZIP images directory', () => {
  const files = unzipSync(createImageBundle([{ ...local, label: '../../evil/name' }], 't').bytes);
  assert.ok(Object.keys(files).every(name => !name.includes('/../')));
  assert.equal(handoffFilename('../unsafe/name'), '-unsafe-name-补图材料.zip');
});

test('guide links wrap filenames with spaces and parentheses in angle brackets', () => {
  const files = unzipSync(createImageBundle([{ ...local, label: 'architecture (v2)' }], 't').bytes);
  const guide = strFromU8(files['补图清单.md']);
  assert.ok(guide.includes('补图文件：[images/01-architecture (v2).png](<images/01-architecture (v2).png>)'));
});
