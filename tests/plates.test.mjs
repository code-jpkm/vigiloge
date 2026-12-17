import test from 'node:test';
import assert from 'node:assert/strict';
import { findPlate, isValidPlate, formatPlate, cleanPlate, plateDistance } from '../lib/plates.js';

test('valid and invalid Indian vehicle numbers', () => {
  for (const p of ['WB23C4567', 'WB23CD4567', 'JH10AB1234', 'OD02BX9087', 'DL1CAB1234', '22BH1234AA', 'MH12DE1433']) assert.ok(isValidPlate(p), p);
  for (const p of ['XX23C4567', 'WB23C456', 'WBC234567', '', 'W823C4567']) assert.ok(!isValidPlate(p), p);
});

test('plate is found inside messy reader output', () => {
  assert.equal(findPlate('WB 23 C 4567').plate, 'WB23C4567');
  assert.equal(findPlate('IND\nWB 23\nCD 4567').plate, 'WB23CD4567');
  assert.equal(findPlate('| JH-10 AB 1234 |').plate, 'JH10AB1234');
  assert.equal(findPlate('hello world'), null);
  assert.equal(findPlate('DL 1C AB 1234').plate, 'DL1CAB1234');
  assert.equal(findPlate('DL 16 AB 1234').plate, 'DL16AB1234');
});

test('look-alike characters are repaired by position', () => {
  assert.equal(findPlate('WB23C4S67').plate, 'WB23C4567');
  assert.equal(findPlate('W823C4567').plate, 'WB23C4567');
  assert.equal(findPlate('JH1OAB1234').plate, 'JH10AB1234');
  assert.equal(findPlate('0D02BX9087').plate, 'OD02BX9087');
});

test('stray border marks do not win over the exact number', () => {
  assert.equal(findPlate('1WB23C45671').plate, 'WB23C4567');
  assert.equal(findPlate('IWB23CD4567I').plate, 'WB23CD4567');
  assert.equal(findPlate('UPB10AB1234').plate, 'PB10AB1234');
});

test('formatting and comparison', () => {
  assert.equal(formatPlate('wb23c4567'), 'WB 23 C 4567');
  assert.equal(formatPlate('22BH1234AA'), '22 BH 1234 AA');
  assert.equal(cleanPlate(' wb-23 c/4567 '), 'WB23C4567');
  assert.equal(plateDistance('WB23C4567', 'WB23C4567'), 0);
  assert.equal(plateDistance('WB23C4567', 'WB23C4561'), 1);
});
