import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateScaleDraft } from './scale-validation.ts';
const scale = () => ({ name: 'Scale', description: '', bands: [{grade_letter: 'F', min_percentage: 0, max_percentage: 40, grade_points: 0, is_pass: false}, {grade_letter: 'P', min_percentage: 40, max_percentage: 100, grade_points: 5, is_pass: true}] });
test('accepts contiguous bands including 0 and 100', () => assert.equal(validateScaleDraft(scale()), null));
test('rejects overlap and gaps', () => { for (const boundary of [39, 41]) { const s = scale(); s.bands[1].min_percentage = boundary; assert.match(validateScaleDraft(s), /contiguous/); } });
test('rejects duplicate grade letters and grade reversal', () => { let s = scale(); s.bands[1].grade_letter = 'f'; assert.match(validateScaleDraft(s), /unique/); s = scale(); s.bands[0].grade_points = 6; assert.match(validateScaleDraft(s), /Higher bands/); });
