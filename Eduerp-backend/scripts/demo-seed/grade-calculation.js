'use strict';

// Matches results.model.js: registered credits include all subjects, while GPA
// and earned credits include only passing subjects.
function calculateGrades(grades) {
  let registered = 0;
  let earned = 0;
  let weightedPoints = 0;
  for (const grade of grades) {
    const credits = Number(grade.credits) || 0;
    registered += credits;
    if (grade.result_status === 'pass') {
      earned += credits;
      weightedPoints += (Number(grade.grade_points) || 0) * credits;
    }
  }
  return {
    gpa: earned > 0 ? Math.round((weightedPoints / earned) * 100) / 100 : null,
    registered,
    earned,
  };
}

module.exports = { calculateGrades };
