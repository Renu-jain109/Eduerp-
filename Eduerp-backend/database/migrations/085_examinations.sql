    CREATE TABLE examinations (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    title VARCHAR(150) NOT NULL,
    code VARCHAR(30) NOT NULL UNIQUE,
    academic_year_id BIGINT UNSIGNED NOT NULL,
    course_id BIGINT UNSIGNED NOT NULL,
    semester_id BIGINT UNSIGNED NOT NULL,
    exam_type ENUM(
        'mid_semester',
        'end_semester',
        'practical',
        'supplementary'
    ) NOT NULL,
    status ENUM(
        'draft',
        'scheduled',
        'ongoing',
        'completed',
        'published',
        'cancelled'
    ) NOT NULL DEFAULT 'draft',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        ON UPDATE CURRENT_TIMESTAMP,

    FOREIGN KEY (academic_year_id) REFERENCES academic_years(id),
    FOREIGN KEY (course_id) REFERENCES courses(id),
    FOREIGN KEY (semester_id) REFERENCES semesters(id)
);

CREATE TABLE examination_schedules (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    examination_id BIGINT UNSIGNED NOT NULL,
    course_subject_id BIGINT UNSIGNED NOT NULL,
    exam_date DATE NOT NULL,
    start_time TIME NOT NULL,
    end_time TIME NOT NULL,
    room VARCHAR(120),
    max_marks DECIMAL(6,2) NOT NULL,
    passing_marks DECIMAL(6,2) NOT NULL,
    invigilator_id BIGINT UNSIGNED,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        ON UPDATE CURRENT_TIMESTAMP,

    FOREIGN KEY (examination_id) REFERENCES examinations(id),
    FOREIGN KEY (course_subject_id) REFERENCES course_subjects(id),
    FOREIGN KEY (invigilator_id) REFERENCES faculty(id),

    UNIQUE (examination_id, course_subject_id),
    CHECK (end_time > start_time),
    CHECK (max_marks > 0),
    CHECK (passing_marks >= 0 AND passing_marks <= max_marks)
);

CREATE TABLE examination_admit_cards (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    examination_id BIGINT UNSIGNED NOT NULL,
    student_id BIGINT UNSIGNED NOT NULL,
    admit_card_number VARCHAR(50) NOT NULL UNIQUE,
    status ENUM('issued', 'revoked') DEFAULT 'issued',
    issued_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,

    FOREIGN KEY (examination_id) REFERENCES examinations(id),
    FOREIGN KEY (student_id) REFERENCES students(id),

    UNIQUE (examination_id, student_id)
);

CREATE TABLE examination_results (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    examination_id BIGINT UNSIGNED NOT NULL,
    student_id BIGINT UNSIGNED NOT NULL,
    status ENUM('draft', 'published') DEFAULT 'draft',
    published_at TIMESTAMP NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        ON UPDATE CURRENT_TIMESTAMP,

    FOREIGN KEY (examination_id) REFERENCES examinations(id),
    FOREIGN KEY (student_id) REFERENCES students(id),

    UNIQUE (examination_id, student_id)
);

CREATE TABLE examination_marks (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    result_id BIGINT UNSIGNED NOT NULL,
    schedule_id BIGINT UNSIGNED NOT NULL,
    marks_obtained DECIMAL(6,2),
    attendance_status ENUM('present', 'absent')
        NOT NULL DEFAULT 'present',
    remarks VARCHAR(255),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        ON UPDATE CURRENT_TIMESTAMP,

    FOREIGN KEY (result_id) REFERENCES examination_results(id),
    FOREIGN KEY (schedule_id) REFERENCES examination_schedules(id),

    UNIQUE (result_id, schedule_id),
    CHECK (marks_obtained >= 0)
);