import type { ScaleInput } from '../../../core/services/results.service';

export function validateScaleDraft(scale: ScaleInput): string | null {
  if (!scale.name.trim() || scale.name.trim().length > 100) return 'Enter a scale name of up to 100 characters.';
  if (scale.description.length > 1000) return 'Description must be at most 1000 characters.';
  if (scale.bands.length < 2 || scale.bands.length > 50) return 'Provide between 2 and 50 bands.';
  const labels = new Set<string>();
  for (const band of scale.bands) {
    const label = band.grade_letter.trim().toUpperCase();
    if (!/^[A-Z0-9+\-]{1,5}$/.test(label) || labels.has(label)) return 'Grade letters must be unique and at most 5 characters.';
    labels.add(label);
    const valid = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && Math.abs(Math.round(v * 100) - v * 100) < 1e-8;
    if (!valid(band.min_percentage) || !valid(band.max_percentage) || band.min_percentage < 0 || band.max_percentage > 100 || band.min_percentage >= band.max_percentage) return 'Enter valid band boundaries with at most two decimal places.';
    if (!valid(band.grade_points) || band.grade_points < 0 || band.grade_points > 99.99) return 'Enter valid grade points.';
  }
  const bands = [...scale.bands].sort((a, b) => a.min_percentage - b.min_percentage);
  if (bands[0].min_percentage !== 0 || bands[bands.length - 1].max_percentage !== 100) return 'Bands must cover the full range from 0 to 100.';
  for (let i = 1; i < bands.length; i++) {
    if (bands[i - 1].max_percentage !== bands[i].min_percentage) return 'Bands must be contiguous and must not overlap.';
    if (bands[i - 1].grade_points > bands[i].grade_points || (bands[i - 1].is_pass && !bands[i].is_pass)) return 'Higher bands cannot have lower points or change from pass to fail.';
  }
  if (!bands.some(b => b.is_pass) || !bands.some(b => !b.is_pass)) return 'At least one pass and one fail band are required.';
  return null;
}
