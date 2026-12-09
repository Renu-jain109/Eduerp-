const { fail } = require('./academicTransaction');
const Documents = require('./sharedDocuments.model');

const fields = {
  full_name: 'Full name', date_of_birth: 'Date of birth', gender: 'Gender', email: 'Email address', mobile: 'Mobile number',
  current_address: 'Current address', permanent_address: 'Permanent address', guardian_name: 'Guardian name',
  guardian_relationship: 'Guardian relationship', guardian_email: 'Guardian email', guardian_mobile: 'Guardian mobile',
  emergency_contact_name: 'Emergency contact name', emergency_contact_mobile: 'Emergency contact number',
};

function missingPersonal(data) {
  return Object.entries(fields).filter(([key]) => typeof data[key] !== 'string' || !data[key].trim())
    .map(([, label]) => label);
}

function validatePersonal(data) {
  const missing = missingPersonal(data);
  if (missing.length) throw fail(422, 'Required information missing: ' + missing.join(', ') + '.');
  for (const key of ['mobile','guardian_mobile','emergency_contact_mobile']) {
    if (!/^\+?[\d ().-]+$/.test(data[key].trim()) || !/^\d{7,15}$/.test(data[key].replace(/\D/g, ''))) {
      throw fail(422, fields[key] + ' must contain 7 to 15 digits.');
    }
  }
  if (!Documents.entryTypes.includes(data.entry_type)) throw fail(422, 'Select the applicant’s entry type.');
}

async function placementChoices(conn, data) {
  const [sections] = await conn.execute('SELECT id,name FROM sections WHERE course_id=? AND academic_year_id=? AND semester_id=? AND status="active" ORDER BY name,id',
    [data.course_id, data.academic_year_id, data.semester_id]);
  const [batches] = data.section_id ? await conn.execute('SELECT id,name FROM batches WHERE section_id=? AND status="active" ORDER BY name,id', [data.section_id]) : [[]];
  return { sections, batches };
}

async function validatePlacement(conn, data) {
  if (!data.curriculum_id) throw fail(422, 'Select an applicable published curriculum.');
  const [[active]] = await conn.execute(`SELECT ay.id FROM academic_years ay JOIN courses c ON c.id=? AND c.status='active'
    JOIN departments d ON d.id=c.department_id AND d.id=? AND d.status='active'
    JOIN semesters s ON s.id=? AND s.course_id=c.id AND s.status='active'
    WHERE ay.id=? AND ay.status='active' AND ? BETWEEN ay.start_date AND ay.end_date`,
  [data.course_id, data.department_id, data.semester_id, data.academic_year_id, data.admission_date]);
  if (!active) throw fail(422, 'Select an active academic placement and an admission date within its academic year.');
  const { sections, batches } = await placementChoices(conn, data);
  if (sections.length && !sections.some(section => Number(section.id) === Number(data.section_id))) throw fail(422, 'Select an active section for this placement.');
  if (batches.length && !batches.some(batch => Number(batch.id) === Number(data.batch_id))) throw fail(422, 'Select an active batch for this section.');
  if (data.enrollment_status && data.enrollment_status !== 'enrolled') throw fail(422, 'Final admission creates an enrolled student record.');
  if (data.parent_id && data.parent_relationship_verified !== true) throw fail(422, 'Confirm the verified relationship before linking the parent.');
}

module.exports = { missingPersonal, validatePersonal, validatePlacement, placementChoices };
