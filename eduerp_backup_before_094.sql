-- MySQL dump 10.13  Distrib 8.0.46, for Win64 (x86_64)
--
-- Host: localhost    Database: eduerp_db
-- ------------------------------------------------------
-- Server version	8.0.46

/*!40101 SET @OLD_CHARACTER_SET_CLIENT=@@CHARACTER_SET_CLIENT */;
/*!40101 SET @OLD_CHARACTER_SET_RESULTS=@@CHARACTER_SET_RESULTS */;
/*!40101 SET @OLD_COLLATION_CONNECTION=@@COLLATION_CONNECTION */;
/*!50503 SET NAMES utf8mb4 */;
/*!40103 SET @OLD_TIME_ZONE=@@TIME_ZONE */;
/*!40103 SET TIME_ZONE='+00:00' */;
/*!40014 SET @OLD_UNIQUE_CHECKS=@@UNIQUE_CHECKS, UNIQUE_CHECKS=0 */;
/*!40014 SET @OLD_FOREIGN_KEY_CHECKS=@@FOREIGN_KEY_CHECKS, FOREIGN_KEY_CHECKS=0 */;
/*!40101 SET @OLD_SQL_MODE=@@SQL_MODE, SQL_MODE='NO_AUTO_VALUE_ON_ZERO' */;
/*!40111 SET @OLD_SQL_NOTES=@@SQL_NOTES, SQL_NOTES=0 */;

--
-- Table structure for table `academic_years`
--

DROP TABLE IF EXISTS `academic_years`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `academic_years` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `name` varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL,
  `start_date` date NOT NULL,
  `end_date` date NOT NULL,
  `is_current` tinyint(1) NOT NULL DEFAULT '0',
  `status` enum('active','inactive') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'active',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `name` (`name`),
  KEY `ix_academic_years_status` (`status`),
  KEY `ix_academic_years_current` (`is_current`)
) ENGINE=InnoDB AUTO_INCREMENT=10 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `academic_years`
--

LOCK TABLES `academic_years` WRITE;
/*!40000 ALTER TABLE `academic_years` DISABLE KEYS */;
INSERT INTO `academic_years` VALUES (8,'2026-2027','2026-02-01','2027-02-02',0,'inactive','2026-11-30 13:55:45','2026-12-02 13:02:00'),(9,'2025-2026','2025-09-01','2026-09-01',1,'active','2026-12-01 06:28:19','2026-12-03 14:37:31');
/*!40000 ALTER TABLE `academic_years` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `activation_codes`
--

DROP TABLE IF EXISTS `activation_codes`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `activation_codes` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `identity_id` bigint unsigned NOT NULL,
  `code_hash` char(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `expires_at` datetime NOT NULL,
  `used_at` datetime DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `code_hash` (`code_hash`),
  KEY `ix_activation_identity` (`identity_id`),
  CONSTRAINT `fk_activation_identity` FOREIGN KEY (`identity_id`) REFERENCES `institutional_identities` (`id`)
) ENGINE=InnoDB AUTO_INCREMENT=34 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `activation_codes`
--

LOCK TABLES `activation_codes` WRITE;
/*!40000 ALTER TABLE `activation_codes` DISABLE KEYS */;
/*!40000 ALTER TABLE `activation_codes` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `activity_log`
--

DROP TABLE IF EXISTS `activity_log`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `activity_log` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `performed_by` bigint unsigned NOT NULL,
  `performer_name` varchar(200) COLLATE utf8mb4_unicode_ci NOT NULL,
  `module` varchar(60) COLLATE utf8mb4_unicode_ci NOT NULL,
  `action` enum('created','updated','archived','restored','linked','unlinked','activated','suspended','reactivated') COLLATE utf8mb4_unicode_ci NOT NULL,
  `entity_id` bigint unsigned DEFAULT NULL,
  `entity_label` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `description` text COLLATE utf8mb4_unicode_ci NOT NULL,
  `created_at` timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `ix_al_created` (`created_at` DESC),
  KEY `ix_al_module` (`module`),
  KEY `ix_al_action` (`action`),
  KEY `ix_al_performer` (`performed_by`),
  CONSTRAINT `fk_al_user` FOREIGN KEY (`performed_by`) REFERENCES `users` (`id`) ON DELETE RESTRICT
) ENGINE=InnoDB AUTO_INCREMENT=83 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `activity_log`
--

LOCK TABLES `activity_log` WRITE;
/*!40000 ALTER TABLE `activity_log` DISABLE KEYS */;
INSERT INTO `activity_log` VALUES (40,19,'Renu Jain','academic-years','created',8,'2026-2027','academic years: 2026-2027 created.','2026-11-30 13:55:45.563'),(41,19,'Renu Jain','academic-years','created',9,'2025-2026','academic years: 2025-2026 created.','2026-12-01 06:28:20.019'),(42,19,'Renu Jain','academic-years','restored',9,'2025-2026','academic years: 2025-2026 restored.','2026-12-01 07:04:51.053'),(43,19,'Renu Jain','academic-years','updated',9,'2025-2026','academic years: 2025-2026 updated.','2026-12-01 07:04:57.432'),(44,19,'Renu Jain','academic-years','updated',8,'2026-2027','academic years: 2026-2027 updated.','2026-12-01 07:21:39.421'),(45,19,'Renu Jain','academic-years','updated',9,'2025-2026','academic years: 2025-2026 updated.','2026-12-01 07:21:42.380'),(46,19,'Renu Jain','academic-years','archived',8,NULL,'academic years archived.','2026-12-01 07:28:01.214'),(47,19,'Renu Jain','academic-years','archived',9,NULL,'academic years archived.','2026-12-01 07:28:04.501'),(48,19,'Renu Jain','academic-years','restored',8,'2026-2027','academic years: 2026-2027 restored.','2026-12-01 07:35:45.198'),(49,19,'Renu Jain','academic-years','updated',8,'2026-2027','academic years: 2026-2027 updated.','2026-12-01 07:35:50.106'),(50,19,'Renu Jain','academic-years','restored',9,'2025-2026','academic years: 2025-2026 restored.','2026-12-01 07:35:52.664'),(51,19,'Renu Jain','academic-years','updated',9,'2025-2026','academic years: 2025-2026 updated.','2026-12-01 08:29:59.760'),(52,19,'Renu Jain','academic-years','updated',8,'2026-2027','academic years: 2026-2027 updated.','2026-12-01 08:30:06.078'),(53,19,'Renu Jain','academic-years','archived',8,NULL,'academic years archived.','2026-12-01 10:32:40.077'),(54,19,'Renu Jain','academic-years','updated',9,'2025-2026','academic years: 2025-2026 updated.','2026-12-01 10:50:47.315'),(55,19,'Renu Jain','academic-years','restored',8,'2026-2027','academic years: 2026-2027 restored.','2026-12-01 10:56:43.443'),(56,19,'Renu Jain','academic-years','archived',9,NULL,'academic years archived.','2026-12-01 10:56:46.186'),(57,19,'Renu Jain','academic-years','updated',8,'2026-2027','academic years: 2026-2027 updated.','2026-12-01 10:56:53.997'),(58,19,'Renu Jain','departments','created',13,'Artificial Intelligence and Data Science','departments: Artificial Intelligence and Data Science created.','2026-12-01 16:28:12.615'),(59,19,'Renu Jain','academic-years','restored',9,'2025-2026','academic years: 2025-2026 restored.','2026-12-02 07:00:47.967'),(60,19,'Renu Jain','academic-years','updated',9,'2025-2026','academic years: 2025-2026 updated.','2026-12-02 07:01:02.971'),(61,19,'Renu Jain','designations','created',2,'Senior Professor','designations: Senior Professor created.','2026-12-02 07:21:29.215'),(62,19,'Renu Jain','designations','activated',2,'Senior Professor','designations: Senior Professor activated.','2026-12-02 12:56:25.305'),(63,19,'Renu Jain','designations','activated',2,'Senior Professor','designations: Senior Professor activated.','2026-12-02 12:57:59.121'),(64,19,'Renu Jain','designations','archived',2,'Senior Professor','designations: Senior Professor archived.','2026-12-02 12:59:12.232'),(65,19,'Renu Jain','designations','activated',2,'Senior Professor','designations: Senior Professor activated.','2026-12-02 12:59:16.333'),(66,19,'Renu Jain','designations','archived',2,'Senior Professor','designations: Senior Professor archived.','2026-12-02 13:01:49.875'),(67,19,'Renu Jain','academic-years','archived',8,NULL,'academic years archived.','2026-12-02 13:02:00.850'),(68,19,'Renu Jain','departments','updated',13,'Artificial Intelligence and Data Science','departments: Artificial Intelligence and Data Science updated.','2026-12-02 16:54:29.058'),(69,19,'Renu Jain','departments','updated',13,'Artificial Intelligence and Data Science','departments: Artificial Intelligence and Data Science updated.','2026-12-02 16:57:19.036'),(70,19,'Renu Jain','departments','updated',13,'Artificial Intelligence and Data Science','departments: Artificial Intelligence and Data Science updated.','2026-12-02 16:57:27.516'),(71,19,'Renu Jain','courses','created',8,'English','courses: English created.','2026-12-02 17:00:25.247'),(72,19,'Renu Jain','courses','created',9,'B.Tech CE','courses: B.Tech CE created.','2026-12-02 17:01:00.339'),(73,19,'Renu Jain','academic-years','updated',9,'2025-2026','academic years: 2025-2026 updated.','2026-12-03 14:37:31.890'),(74,19,'Renu Jain','courses','updated',9,'B.Tech CE','courses: B.Tech CE updated.','2026-12-03 18:08:37.884'),(75,19,'Renu Jain','courses','updated',8,'English','courses: English updated.','2026-12-03 18:31:00.629'),(76,19,'Renu Jain','semesters','created',8,'B.tech CE Sem-1','semesters: B.tech CE Sem-1 created.','2026-12-04 05:11:56.372'),(77,19,'Renu Jain','semesters','updated',8,'B.tech CE Sem-1','semesters: B.tech CE Sem-1 updated.','2026-12-04 05:41:07.375'),(78,19,'Renu Jain','semesters','updated',8,'B.tech CE Sem-1','semesters: B.tech CE Sem-1 updated.','2026-12-04 05:48:09.591'),(79,19,'Renu Jain','semesters','updated',8,'B.tech CE Sem-1','semesters: B.tech CE Sem-1 updated.','2026-12-04 05:48:35.976'),(80,19,'Renu Jain','sections-batches','created',23,'R-12','sections batches: R-12 created.','2026-12-04 13:13:54.954'),(81,19,'Renu Jain','sections-batches','created',15,'batch 1','sections batches: batch 1 created.','2026-12-04 13:25:33.013'),(82,19,'Renu Jain','sections-batches','updated',15,'batch 1','sections batches: batch 1 updated.','2026-12-05 05:52:35.572');
/*!40000 ALTER TABLE `activity_log` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `attendance_records`
--

DROP TABLE IF EXISTS `attendance_records`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `attendance_records` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `session_id` bigint unsigned NOT NULL,
  `student_id` bigint unsigned NOT NULL,
  `status` enum('present','absent','late','excused') COLLATE utf8mb4_unicode_ci NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_attendance_student_session` (`session_id`,`student_id`),
  KEY `ix_attendance_student` (`student_id`),
  CONSTRAINT `fk_attendance_record_session` FOREIGN KEY (`session_id`) REFERENCES `attendance_sessions` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_attendance_record_student` FOREIGN KEY (`student_id`) REFERENCES `students` (`id`) ON DELETE RESTRICT
) ENGINE=InnoDB AUTO_INCREMENT=16 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `attendance_records`
--

LOCK TABLES `attendance_records` WRITE;
/*!40000 ALTER TABLE `attendance_records` DISABLE KEYS */;
/*!40000 ALTER TABLE `attendance_records` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `attendance_sessions`
--

DROP TABLE IF EXISTS `attendance_sessions`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `attendance_sessions` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `allocation_id` bigint unsigned NOT NULL,
  `session_date` date NOT NULL,
  `created_by` bigint unsigned NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_attendance_allocation_date` (`allocation_id`,`session_date`),
  KEY `fk_attendance_creator` (`created_by`),
  CONSTRAINT `fk_attendance_allocation` FOREIGN KEY (`allocation_id`) REFERENCES `subject_allocations` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_attendance_creator` FOREIGN KEY (`created_by`) REFERENCES `users` (`id`) ON DELETE RESTRICT
) ENGINE=InnoDB AUTO_INCREMENT=10 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `attendance_sessions`
--

LOCK TABLES `attendance_sessions` WRITE;
/*!40000 ALTER TABLE `attendance_sessions` DISABLE KEYS */;
/*!40000 ALTER TABLE `attendance_sessions` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `auth_sessions`
--

DROP TABLE IF EXISTS `auth_sessions`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `auth_sessions` (
  `id` char(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `user_id` bigint unsigned NOT NULL,
  `expires_at` datetime NOT NULL,
  `revoked_at` datetime DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `ix_session_user` (`user_id`),
  CONSTRAINT `fk_session_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `auth_sessions`
--

LOCK TABLES `auth_sessions` WRITE;
/*!40000 ALTER TABLE `auth_sessions` DISABLE KEYS */;
INSERT INTO `auth_sessions` VALUES ('01734ed39befe893dcac0726c436d19987af7f35dcc47d7d1ac23a87b48e1a89',19,'2026-12-04 16:08:49',NULL,'2026-12-04 15:08:49'),('0490dc62b7182bb5889ebf7b12dbb0c1452c85c7f0ddf5c6250a296760fbe8f4',19,'2026-12-04 15:07:37',NULL,'2026-12-04 14:07:37'),('077ab7632acc3e091a122f9baf7d59ff703827eb1cc31f906d752e3a4c3e1cfc',19,'2026-12-05 07:24:13',NULL,'2026-12-05 06:24:13'),('08a5aa7e181f8219e95c5197898250472e793a624fc39e6c5b9fe332b9f99457',19,'2026-12-04 07:08:53',NULL,'2026-12-04 06:08:53'),('0b7e094cc279597c99e52c6dcc112eed0e4226141a980ae1a129dea0710928a6',81,'2026-11-30 15:39:22',NULL,'2026-11-30 14:39:22'),('0c5b9d70c493ca2c316619918d37b7fea5e314565766dfe18af2280ae42a9534',19,'2026-12-01 06:40:44',NULL,'2026-12-01 05:40:44'),('0f27629f195b6078613e5fb51d844f77ea1785e1e70ee57df9a2e32c9490a4c9',19,'2026-12-04 12:44:24',NULL,'2026-12-04 11:44:24'),('11c06f8bb5a85bed7dc82c68a8de937efbf249e888638350ee7449a3c4b354bb',19,'2026-12-02 08:00:25',NULL,'2026-12-02 07:00:25'),('143045c6f0f5bedaa8385fa90e275eeecccf282bddb52e35c48308ac26d43b09',19,'2026-11-29 19:25:23','2026-11-29 18:25:23','2026-11-29 18:25:23'),('17419fbf42105922bafac8295a4f519a78582c39da72b6d7598b4a323dfcb788',19,'2026-12-03 19:03:05',NULL,'2026-12-03 18:03:05'),('1a33ef14b896080de8d39c37dd9ba4ad46cb90d1e8df3c73052d859b887b4031',19,'2026-11-30 14:08:59',NULL,'2026-11-30 13:08:59'),('1cb30375fba1fe1234c943e43cde4be671c4e93af6b9eec8b1478ca73179c42c',19,'2026-11-30 08:43:44',NULL,'2026-11-30 07:43:44'),('1dcfbe225f34e88d147ab89a5ba7e32abb93e89ea7bbea43dd76fbdc1a270716',19,'2026-11-29 19:14:21',NULL,'2026-11-29 18:14:21'),('22e4726d44714c147e6b28d13abeedb237c6ed4dba6a83e7798f675a0692677c',19,'2026-12-02 13:13:56',NULL,'2026-12-02 12:13:56'),('251cdb8f4b2f2ae05a60653778163c319ba787b4fc1f26cc1d3d764b8fa07bcf',19,'2026-12-03 14:48:37',NULL,'2026-12-03 13:48:37'),('2710791b01ae5bc0f0c961b1e8610e8981ba8eb50792e3908e964d81ba8190a7',19,'2026-12-04 05:00:48',NULL,'2026-12-04 04:00:48'),('27347c3775799c17ccfc3188a5dc6fe9d353f0a39ee068aae7d186834a8a82bc',19,'2026-12-03 20:05:38',NULL,'2026-12-03 19:05:38'),('27cab2868f36c69d4eff75b1ab14b12e5098e647410ed16c34ad1bd447cdc97e',19,'2026-11-30 07:29:56',NULL,'2026-11-30 06:29:56'),('2e6e26e4b16132f731d1a6fcccd4938e0a63566701788a976beba75cbd64e8fc',19,'2026-11-30 05:19:59',NULL,'2026-11-30 04:19:59'),('355d6d5b7602d2831cf6baae08d4494c19eb2751271c52feadd399709bd0c519',19,'2026-12-03 06:29:01',NULL,'2026-12-03 05:29:01'),('381097156b45ce7d8b5ada34d7161c937f729d063c9ea80f54dbef88ee8a5f93',19,'2026-11-29 19:03:59',NULL,'2026-11-29 18:03:59'),('3ff58d7caefd364b9dcc18a30d35fa09debfe2db91d12a69294c7b45784da626',19,'2026-11-30 11:01:42',NULL,'2026-11-30 10:01:42'),('4454d5be12027f6664e6e3a827832be5f1669b2e3dcca2c12cadb98929aaeb37',19,'2026-11-29 18:50:07',NULL,'2026-11-29 17:50:07'),('4a1a127f9809e83cb4be85d76c4163fece067a209d1cdb2147856d11ec602b12',19,'2026-12-01 08:45:40',NULL,'2026-12-01 07:45:40'),('519f222db3b3a67609a7c7f1a3f05573c36b91db2b8a1f4ba80c0527d26793a7',19,'2026-12-03 05:10:42',NULL,'2026-12-03 04:10:42'),('52ffee6cab7480bb30fe2a3b55deec4a405e941ecf4071e90a89298cd00f0589',19,'2026-12-05 11:24:13',NULL,'2026-12-05 10:24:13'),('59bfd8c94676e2e6cf89a1ff30b0ad20269fd5d8fcb38f295b003ed8b00026cb',19,'2026-11-30 06:21:10',NULL,'2026-11-30 05:21:10'),('5fc0a20b90742318bb0ff8a242b651b2d4474efa397ac6f399011c084aa0e3fa',19,'2026-11-29 16:58:32',NULL,'2026-11-29 15:58:32'),('6025d0cfdf07cbe7770573cfa16be6e301557b2d6655c4436839a7ebe468f604',81,'2026-11-30 08:24:03','2026-11-30 11:05:47','2026-11-30 07:24:03'),('61c7523cd32810c5bdfef32c56eaed63c7e7e2ea7656f29e084b3ecb3801c74f',81,'2026-11-30 12:18:55',NULL,'2026-11-30 11:18:55'),('64184b51f5b20ecb3871261f8251de3e514a7db236367584c5d85bc72180454f',19,'2026-12-01 14:27:41',NULL,'2026-12-01 13:27:41'),('65183472c6c594128f2b5dc54cf91b79b9aba046a4d75274c0e1a6a7e71344a8',19,'2026-12-03 15:57:30',NULL,'2026-12-03 14:57:30'),('66a215829a0c41cb7bfc21443b2f096b017a442076b31efde4bbf4e2aa6d1d15',81,'2026-11-30 14:24:44',NULL,'2026-11-30 13:24:44'),('6d60d9ff4aa430df3d629199cc4215e3c5c1d9ad845132dee759686f3d4bca8b',19,'2026-12-01 10:04:00',NULL,'2026-12-01 09:04:00'),('70cba5db6e8fa76c3f482f089cc89826eef24a6a9f83922a51041059d2d8d3d3',19,'2026-12-01 17:23:22',NULL,'2026-12-01 16:23:22'),('71bb698285d15276c31f362774d2b109a84db6d5231659179a053f114ee37b7b',19,'2026-12-04 18:08:29',NULL,'2026-12-04 17:08:29'),('71cdaafe2eb10d38b0c40d593a5b30b7103ab4e9d4eda8e2b3148a25ff4d0528',19,'2026-12-04 14:02:07',NULL,'2026-12-04 13:02:07'),('73e12d73c48917e9b70112562e102d492252ad59305da92bc442b6026dacec9a',19,'2026-12-01 15:45:12',NULL,'2026-12-01 14:45:12'),('76b6c60339cbf294036107f81798f89597c5261f2cff69c482cc7f1b4b40d5da',19,'2026-12-01 05:48:37','2026-12-01 05:40:19','2026-12-01 04:48:37'),('7d57926fccae3d833b148c26f98bffb58d4c1a1ac3aea4420bfc1fb5633d0bbc',19,'2026-11-29 19:00:26',NULL,'2026-11-29 18:00:26'),('7ed90548d940a7c15ffe44c4a37798dce3c4cadad787fd092860edc20e802f37',19,'2026-12-02 06:31:04',NULL,'2026-12-02 05:31:04'),('878f8fcf3f895da19dc3e58f297f701b033f649948fa71498864827e2a4e58ab',19,'2026-12-02 17:35:58',NULL,'2026-12-02 16:35:58'),('8824e3e63fd198249ce68ae72d1f715ba03d608727d4a2f6cac7eb11f045106d',19,'2026-12-02 06:57:55',NULL,'2026-12-02 05:57:55'),('8be041533259605cd97433c857024a62791108ce663fed2a0e57cef8f287b368',19,'2026-11-30 18:14:08',NULL,'2026-11-30 17:14:08'),('91218faa3a769dfc380c92da12021c9e83106741adad6bcb669ea30cc5ab44cc',19,'2026-12-05 05:08:14',NULL,'2026-12-05 04:08:14'),('92ff1fcf41d8c27bed44e341a6ef7dac0e11783757e56e5454edc1e4c0ab617a',19,'2026-12-02 09:01:10',NULL,'2026-12-02 08:01:10'),('9e2e4692610718eae61b55ccfe27b5c72ee8ece16616e4d26e4d9caad8abe77e',19,'2026-11-30 18:10:04',NULL,'2026-11-30 17:10:04'),('9f5bf0a07a182e55bbb3f3a2bb68ad3c202e63d071ecd007c9bd29c281af3a04',19,'2026-12-03 06:24:03','2026-12-03 05:28:48','2026-12-03 05:24:03'),('a355f873805c7af0f02837d53329ea8969a3f39a927fbf5c0a0790bccef28326',19,'2026-12-04 08:18:39',NULL,'2026-12-04 07:18:39'),('ae93fdb27fc1dcbf1a6494958c11701c3c14aa6377187755a64b1ab11ec713b3',19,'2026-11-29 19:20:33','2026-11-29 18:20:33','2026-11-29 18:20:33'),('aeea0e53c9125ff4e9ecf663ea5e2d632095450c80f33333d1e6afab4f03a379',19,'2026-11-30 18:02:47','2026-11-30 17:09:45','2026-11-30 17:02:47'),('bcdd6ecbc3544ac05a5bcaa1337ae082ff232cb952f1f00bfa8701af9290dd51',19,'2026-11-30 19:09:10',NULL,'2026-11-30 18:09:10'),('c748dbd97ecb73e70a5dfb8fcbb2156d3bd737b14ff4e25bf0a5ce23d7d1ed9e',19,'2026-12-03 13:48:34',NULL,'2026-12-03 12:48:34'),('caad94678251b742f56dee20fc66f4d7728345725aeca9df57c31a6a6abdacd7',19,'2026-12-04 06:02:28',NULL,'2026-12-04 05:02:28'),('cabbf0687daf980e209d59d3bee380887204060e587651ab693b5600b0180d4f',19,'2026-12-03 12:48:03',NULL,'2026-12-03 11:48:03'),('d371efa64da946b2c1108efd1c014e6d6c8af713a0ea5bbab7673cf1dd10fe71',19,'2026-12-03 17:54:32',NULL,'2026-12-03 16:54:32'),('d6ebf2467e64875b1ff21d51b839f519d27aa41e23c7388d517f8d6df8d29a2c',19,'2026-11-30 12:11:00',NULL,'2026-11-30 11:11:00'),('dbb53b7c195f3dfdbd64e0b68717ad1328c29c3e3453d1f33758e4bb1f6ad299',19,'2026-12-03 06:31:17',NULL,'2026-12-03 05:31:17'),('dca51a0c43930133a98d815e0ebbcec109f1ba8cc61a8e0132bf6e8131e1bb9b',19,'2026-12-01 07:44:50',NULL,'2026-12-01 06:44:50'),('de11df51c72224cbea3044b177a5e1c00a763d36c1419170b3a040177fdd237c',19,'2026-12-02 05:41:14',NULL,'2026-12-02 04:41:14'),('e14ecab6f0604d689281e46d30121699740fcecd64aa02bf43cb13156166386d',19,'2026-12-01 11:15:32',NULL,'2026-12-01 10:15:32'),('e23f14c85016806da0954418478a935f5d4604625001f36dbe1109195d8def30',19,'2026-12-01 06:40:22',NULL,'2026-12-01 05:40:22'),('e2c30b1fff2ded687e514248ddadee566285087057cbf90596c6a1b2261b1726',19,'2026-12-05 12:09:15',NULL,'2026-12-05 11:09:15'),('ea5ffab461c4f50dfd9f3dd5ad7ce3ed35181e710f301d2ba00e25ed3b5b2194',19,'2026-11-30 16:20:05',NULL,'2026-11-30 15:20:05'),('f625e455240a33f21789aa3dc7600d35c9559a2ff30442211a56759bb5edb8d1',19,'2026-12-05 06:14:05',NULL,'2026-12-05 05:14:05'),('f8745f029ba749e37c93a28b1afcdd65411e68cbd6cb53977fa64159fedab97f',19,'2026-12-01 18:26:41',NULL,'2026-12-01 17:26:41'),('f9955e876ac98a1a88a32aaab50ecc6ed1af1f359ea41eccd7a9b86aa865a933',19,'2026-11-30 15:12:54',NULL,'2026-11-30 14:12:54'),('fde05fcf6634c3fee7f29ae6da31a46695406b4169005c9822b996b0c38c2592',19,'2026-12-04 14:03:36',NULL,'2026-12-04 13:03:36');
/*!40000 ALTER TABLE `auth_sessions` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `batches`
--

DROP TABLE IF EXISTS `batches`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `batches` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `name` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL,
  `section_id` bigint unsigned NOT NULL,
  `status` enum('active','inactive') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'active',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `batch_code` varchar(40) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `division_type` enum('theory','practical_lab','tutorial') COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `coordinator_faculty_id` bigint unsigned DEFAULT NULL,
  `max_capacity` int unsigned DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_batches_section_name` (`name`,`section_id`),
  UNIQUE KEY `uq_batches_batch_code` (`batch_code`),
  KEY `section_id` (`section_id`),
  KEY `ix_batches_status` (`status`),
  KEY `fk_batches_coordinator` (`coordinator_faculty_id`),
  CONSTRAINT `batches_ibfk_1` FOREIGN KEY (`section_id`) REFERENCES `sections` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_batches_coordinator` FOREIGN KEY (`coordinator_faculty_id`) REFERENCES `faculty` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB AUTO_INCREMENT=17 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `batches`
--

LOCK TABLES `batches` WRITE;
/*!40000 ALTER TABLE `batches` DISABLE KEYS */;
INSERT INTO `batches` VALUES (15,'batch 1',23,'active','2026-12-04 13:25:32','2026-12-05 05:52:35','Batch-123','practical_lab',NULL,50);
/*!40000 ALTER TABLE `batches` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `course_subjects`
--

DROP TABLE IF EXISTS `course_subjects`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `course_subjects` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `course_id` bigint unsigned NOT NULL,
  `semester_id` bigint unsigned NOT NULL,
  `subject_id` bigint unsigned NOT NULL,
  `is_elective` tinyint(1) NOT NULL DEFAULT '0',
  `status` enum('active','inactive') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'active',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_curriculum_mapping` (`course_id`,`semester_id`,`subject_id`),
  KEY `fk_curriculum_semester` (`semester_id`),
  KEY `fk_curriculum_subject` (`subject_id`),
  CONSTRAINT `fk_curriculum_course` FOREIGN KEY (`course_id`) REFERENCES `courses` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_curriculum_semester` FOREIGN KEY (`semester_id`) REFERENCES `semesters` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_curriculum_subject` FOREIGN KEY (`subject_id`) REFERENCES `subjects` (`id`) ON DELETE RESTRICT
) ENGINE=InnoDB AUTO_INCREMENT=8 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `course_subjects`
--

LOCK TABLES `course_subjects` WRITE;
/*!40000 ALTER TABLE `course_subjects` DISABLE KEYS */;
/*!40000 ALTER TABLE `course_subjects` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `courses`
--

DROP TABLE IF EXISTS `courses`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `courses` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `code` varchar(20) COLLATE utf8mb4_unicode_ci NOT NULL,
  `name` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL,
  `department_id` bigint unsigned NOT NULL,
  `degree_type` enum('bachelor','master','phd') COLLATE utf8mb4_unicode_ci NOT NULL,
  `duration_years` int NOT NULL,
  `total_semesters` int NOT NULL,
  `credits` int DEFAULT NULL,
  `description` text COLLATE utf8mb4_unicode_ci,
  `status` enum('active','inactive') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'active',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `code` (`code`),
  KEY `department_id` (`department_id`),
  KEY `ix_courses_status` (`status`),
  CONSTRAINT `courses_ibfk_1` FOREIGN KEY (`department_id`) REFERENCES `departments` (`id`) ON DELETE RESTRICT
) ENGINE=InnoDB AUTO_INCREMENT=10 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `courses`
--

LOCK TABLES `courses` WRITE;
/*!40000 ALTER TABLE `courses` DISABLE KEYS */;
INSERT INTO `courses` VALUES (8,'CA','English',13,'bachelor',1,4,304,'oijifornhgowienbgvrhjklgjhigkfckljhgfkmjhgjfkdjfhdksjhf','active','2026-12-02 17:00:25','2026-12-03 18:31:00'),(9,'B.Tech CE','B.Tech CE',13,'master',4,8,198,'','active','2026-12-02 17:01:00','2026-12-03 18:08:37');
/*!40000 ALTER TABLE `courses` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `departments`
--

DROP TABLE IF EXISTS `departments`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `departments` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `code` varchar(20) COLLATE utf8mb4_unicode_ci NOT NULL,
  `name` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL,
  `description` text COLLATE utf8mb4_unicode_ci,
  `status` enum('active','inactive') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'active',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `hod_faculty_id` bigint unsigned DEFAULT NULL,
  `department_email` varchar(254) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `department_phone` varchar(30) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `code` (`code`),
  KEY `ix_departments_status` (`status`),
  KEY `fk_departments_hod_faculty` (`hod_faculty_id`),
  CONSTRAINT `fk_departments_hod_faculty` FOREIGN KEY (`hod_faculty_id`) REFERENCES `faculty` (`id`) ON DELETE RESTRICT
) ENGINE=InnoDB AUTO_INCREMENT=14 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `departments`
--

LOCK TABLES `departments` WRITE;
/*!40000 ALTER TABLE `departments` DISABLE KEYS */;
INSERT INTO `departments` VALUES (13,'AI','Artificial Intelligence and Data Science','Learning to configure about how to master in LLMs','active','2026-12-01 16:28:12','2026-12-02 16:54:29',NULL,NULL,NULL);
/*!40000 ALTER TABLE `departments` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `designations`
--

DROP TABLE IF EXISTS `designations`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `designations` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `code` varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL,
  `name` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL,
  `category` varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'unclassified',
  `hierarchy_rank` int unsigned DEFAULT NULL,
  `academic_level` varchar(100) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `description` text COLLATE utf8mb4_unicode_ci,
  `status` enum('active','inactive') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'active',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_designations_code` (`code`),
  UNIQUE KEY `uq_designations_name` (`name`),
  KEY `ix_designations_status_category` (`status`,`category`),
  KEY `ix_designations_hierarchy` (`hierarchy_rank`)
) ENGINE=InnoDB AUTO_INCREMENT=4 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `designations`
--

LOCK TABLES `designations` WRITE;
/*!40000 ALTER TABLE `designations` DISABLE KEYS */;
INSERT INTO `designations` VALUES (2,'SP','Senior Professor','research',1,NULL,'Provides senior academic leadership, research guidance and faculty mentoring.','inactive','2026-12-02 07:21:29','2026-12-02 13:01:49');
/*!40000 ALTER TABLE `designations` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `examination_admit_cards`
--

DROP TABLE IF EXISTS `examination_admit_cards`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `examination_admit_cards` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `examination_id` bigint unsigned NOT NULL,
  `student_id` bigint unsigned NOT NULL,
  `admit_card_number` varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL,
  `status` enum('issued','revoked') COLLATE utf8mb4_unicode_ci DEFAULT 'issued',
  `issued_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `admit_card_number` (`admit_card_number`),
  UNIQUE KEY `examination_id` (`examination_id`,`student_id`),
  KEY `student_id` (`student_id`),
  CONSTRAINT `examination_admit_cards_ibfk_1` FOREIGN KEY (`examination_id`) REFERENCES `examinations` (`id`),
  CONSTRAINT `examination_admit_cards_ibfk_2` FOREIGN KEY (`student_id`) REFERENCES `students` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `examination_admit_cards`
--

LOCK TABLES `examination_admit_cards` WRITE;
/*!40000 ALTER TABLE `examination_admit_cards` DISABLE KEYS */;
/*!40000 ALTER TABLE `examination_admit_cards` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `examination_marks`
--

DROP TABLE IF EXISTS `examination_marks`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `examination_marks` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `result_id` bigint unsigned NOT NULL,
  `schedule_id` bigint unsigned NOT NULL,
  `marks_obtained` decimal(6,2) DEFAULT NULL,
  `attendance_status` enum('present','absent') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'present',
  `remarks` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `result_id` (`result_id`,`schedule_id`),
  KEY `schedule_id` (`schedule_id`),
  CONSTRAINT `examination_marks_ibfk_1` FOREIGN KEY (`result_id`) REFERENCES `examination_results` (`id`),
  CONSTRAINT `examination_marks_ibfk_2` FOREIGN KEY (`schedule_id`) REFERENCES `examination_schedules` (`id`),
  CONSTRAINT `examination_marks_chk_1` CHECK ((`marks_obtained` >= 0))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `examination_marks`
--

LOCK TABLES `examination_marks` WRITE;
/*!40000 ALTER TABLE `examination_marks` DISABLE KEYS */;
/*!40000 ALTER TABLE `examination_marks` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `examination_results`
--

DROP TABLE IF EXISTS `examination_results`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `examination_results` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `examination_id` bigint unsigned NOT NULL,
  `student_id` bigint unsigned NOT NULL,
  `status` enum('draft','published') COLLATE utf8mb4_unicode_ci DEFAULT 'draft',
  `published_at` timestamp NULL DEFAULT NULL,
  `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `examination_id` (`examination_id`,`student_id`),
  KEY `student_id` (`student_id`),
  CONSTRAINT `examination_results_ibfk_1` FOREIGN KEY (`examination_id`) REFERENCES `examinations` (`id`),
  CONSTRAINT `examination_results_ibfk_2` FOREIGN KEY (`student_id`) REFERENCES `students` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `examination_results`
--

LOCK TABLES `examination_results` WRITE;
/*!40000 ALTER TABLE `examination_results` DISABLE KEYS */;
/*!40000 ALTER TABLE `examination_results` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `examination_schedules`
--

DROP TABLE IF EXISTS `examination_schedules`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `examination_schedules` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `examination_id` bigint unsigned NOT NULL,
  `course_subject_id` bigint unsigned NOT NULL,
  `exam_date` date NOT NULL,
  `start_time` time NOT NULL,
  `end_time` time NOT NULL,
  `room` varchar(120) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `max_marks` decimal(6,2) NOT NULL,
  `passing_marks` decimal(6,2) NOT NULL,
  `invigilator_id` bigint unsigned DEFAULT NULL,
  `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `examination_id` (`examination_id`,`course_subject_id`),
  KEY `course_subject_id` (`course_subject_id`),
  KEY `invigilator_id` (`invigilator_id`),
  CONSTRAINT `examination_schedules_ibfk_1` FOREIGN KEY (`examination_id`) REFERENCES `examinations` (`id`),
  CONSTRAINT `examination_schedules_ibfk_2` FOREIGN KEY (`course_subject_id`) REFERENCES `course_subjects` (`id`),
  CONSTRAINT `examination_schedules_ibfk_3` FOREIGN KEY (`invigilator_id`) REFERENCES `faculty` (`id`),
  CONSTRAINT `examination_schedules_chk_1` CHECK ((`end_time` > `start_time`)),
  CONSTRAINT `examination_schedules_chk_2` CHECK ((`max_marks` > 0)),
  CONSTRAINT `examination_schedules_chk_3` CHECK (((`passing_marks` >= 0) and (`passing_marks` <= `max_marks`)))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `examination_schedules`
--

LOCK TABLES `examination_schedules` WRITE;
/*!40000 ALTER TABLE `examination_schedules` DISABLE KEYS */;
/*!40000 ALTER TABLE `examination_schedules` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `examinations`
--

DROP TABLE IF EXISTS `examinations`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `examinations` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `title` varchar(150) COLLATE utf8mb4_unicode_ci NOT NULL,
  `code` varchar(30) COLLATE utf8mb4_unicode_ci NOT NULL,
  `academic_year_id` bigint unsigned NOT NULL,
  `course_id` bigint unsigned NOT NULL,
  `semester_id` bigint unsigned NOT NULL,
  `exam_type` enum('mid_semester','end_semester','practical','supplementary') COLLATE utf8mb4_unicode_ci NOT NULL,
  `status` enum('draft','scheduled','ongoing','completed','published','cancelled') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'draft',
  `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `code` (`code`),
  KEY `academic_year_id` (`academic_year_id`),
  KEY `course_id` (`course_id`),
  KEY `semester_id` (`semester_id`),
  CONSTRAINT `examinations_ibfk_1` FOREIGN KEY (`academic_year_id`) REFERENCES `academic_years` (`id`),
  CONSTRAINT `examinations_ibfk_2` FOREIGN KEY (`course_id`) REFERENCES `courses` (`id`),
  CONSTRAINT `examinations_ibfk_3` FOREIGN KEY (`semester_id`) REFERENCES `semesters` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `examinations`
--

LOCK TABLES `examinations` WRITE;
/*!40000 ALTER TABLE `examinations` DISABLE KEYS */;
/*!40000 ALTER TABLE `examinations` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `faculty`
--

DROP TABLE IF EXISTS `faculty`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `faculty` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `identity_id` bigint unsigned NOT NULL,
  `faculty_code` varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL,
  `department_id` bigint unsigned NOT NULL,
  `designation` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL,
  `qualification` varchar(150) COLLATE utf8mb4_unicode_ci NOT NULL,
  `joining_date` date NOT NULL,
  `employment_status` enum('active','on_leave','resigned','inactive') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'active',
  `status` enum('active','inactive') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'active',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `designation_id` bigint unsigned DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `identity_id` (`identity_id`),
  UNIQUE KEY `faculty_code` (`faculty_code`),
  KEY `ix_faculty_department` (`department_id`),
  KEY `ix_faculty_status` (`status`),
  KEY `ix_faculty_designation` (`designation_id`),
  CONSTRAINT `fk_faculty_department_v2` FOREIGN KEY (`department_id`) REFERENCES `departments` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_faculty_designation` FOREIGN KEY (`designation_id`) REFERENCES `designations` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `fk_faculty_identity_v2` FOREIGN KEY (`identity_id`) REFERENCES `institutional_identities` (`id`) ON DELETE RESTRICT
) ENGINE=InnoDB AUTO_INCREMENT=23 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `faculty`
--

LOCK TABLES `faculty` WRITE;
/*!40000 ALTER TABLE `faculty` DISABLE KEYS */;
/*!40000 ALTER TABLE `faculty` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `institutional_identities`
--

DROP TABLE IF EXISTS `institutional_identities`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `institutional_identities` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `role_id` tinyint unsigned NOT NULL,
  `institutional_id` varchar(100) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `email` varchar(254) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `mobile` varchar(30) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `full_name` varchar(200) COLLATE utf8mb4_unicode_ci NOT NULL,
  `status` enum('active','inactive') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'active',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_identity_role_id` (`role_id`,`institutional_id`),
  UNIQUE KEY `uq_identity_role_email` (`role_id`,`email`),
  UNIQUE KEY `uq_identity_role_mobile` (`role_id`,`mobile`),
  CONSTRAINT `fk_identity_role` FOREIGN KEY (`role_id`) REFERENCES `roles` (`id`)
) ENGINE=InnoDB AUTO_INCREMENT=153 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `institutional_identities`
--

LOCK TABLES `institutional_identities` WRITE;
/*!40000 ALTER TABLE `institutional_identities` DISABLE KEYS */;
INSERT INTO `institutional_identities` VALUES (22,1,'ADM001','admin@eduerp.edu',NULL,'Renu Jain','active','2026-11-26 13:01:34','2026-11-29 15:51:27'),(152,3,'PHASE2-TEST-faculty-43af8b116dfb03bb',NULL,NULL,'Manual test faculty','active','2026-11-30 07:22:18','2026-11-30 07:22:18');
/*!40000 ALTER TABLE `institutional_identities` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `parent_student_relationships`
--

DROP TABLE IF EXISTS `parent_student_relationships`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `parent_student_relationships` (
  `parent_identity_id` bigint unsigned NOT NULL,
  `student_identity_id` bigint unsigned NOT NULL,
  `verified_at` datetime DEFAULT NULL,
  PRIMARY KEY (`parent_identity_id`,`student_identity_id`),
  KEY `fk_relationship_student` (`student_identity_id`),
  CONSTRAINT `fk_relationship_parent` FOREIGN KEY (`parent_identity_id`) REFERENCES `institutional_identities` (`id`),
  CONSTRAINT `fk_relationship_student` FOREIGN KEY (`student_identity_id`) REFERENCES `institutional_identities` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `parent_student_relationships`
--

LOCK TABLES `parent_student_relationships` WRITE;
/*!40000 ALTER TABLE `parent_student_relationships` DISABLE KEYS */;
/*!40000 ALTER TABLE `parent_student_relationships` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `parents`
--

DROP TABLE IF EXISTS `parents`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `parents` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `identity_id` bigint unsigned NOT NULL,
  `parent_id` varchar(30) COLLATE utf8mb4_unicode_ci NOT NULL,
  `status` enum('active','inactive') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'active',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `identity_id` (`identity_id`),
  UNIQUE KEY `parent_id` (`parent_id`),
  CONSTRAINT `fk_parent_identity` FOREIGN KEY (`identity_id`) REFERENCES `institutional_identities` (`id`)
) ENGINE=InnoDB AUTO_INCREMENT=19 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `parents`
--

LOCK TABLES `parents` WRITE;
/*!40000 ALTER TABLE `parents` DISABLE KEYS */;
/*!40000 ALTER TABLE `parents` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `roles`
--

DROP TABLE IF EXISTS `roles`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `roles` (
  `id` tinyint unsigned NOT NULL AUTO_INCREMENT,
  `name` varchar(20) COLLATE utf8mb4_unicode_ci NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `name` (`name`)
) ENGINE=InnoDB AUTO_INCREMENT=6 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `roles`
--

LOCK TABLES `roles` WRITE;
/*!40000 ALTER TABLE `roles` DISABLE KEYS */;
INSERT INTO `roles` VALUES (1,'admin'),(3,'faculty'),(4,'parent'),(2,'student');
/*!40000 ALTER TABLE `roles` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `sections`
--

DROP TABLE IF EXISTS `sections`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `sections` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `name` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL,
  `course_id` bigint unsigned NOT NULL,
  `academic_year_id` bigint unsigned NOT NULL,
  `semester_id` bigint unsigned NOT NULL,
  `status` enum('active','inactive') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'active',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_sections_scope` (`name`,`course_id`,`academic_year_id`,`semester_id`),
  KEY `course_id` (`course_id`),
  KEY `academic_year_id` (`academic_year_id`),
  KEY `semester_id` (`semester_id`),
  KEY `ix_sections_status` (`status`),
  CONSTRAINT `sections_ibfk_1` FOREIGN KEY (`course_id`) REFERENCES `courses` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `sections_ibfk_2` FOREIGN KEY (`academic_year_id`) REFERENCES `academic_years` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `sections_ibfk_3` FOREIGN KEY (`semester_id`) REFERENCES `semesters` (`id`) ON DELETE RESTRICT
) ENGINE=InnoDB AUTO_INCREMENT=24 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `sections`
--

LOCK TABLES `sections` WRITE;
/*!40000 ALTER TABLE `sections` DISABLE KEYS */;
INSERT INTO `sections` VALUES (23,'R-12',9,9,8,'active','2026-12-04 13:13:54','2026-12-04 13:13:54');
/*!40000 ALTER TABLE `sections` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `semesters`
--

DROP TABLE IF EXISTS `semesters`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `semesters` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `course_id` bigint unsigned NOT NULL,
  `name` varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL,
  `semester_number` smallint unsigned DEFAULT NULL,
  `start_date` date NOT NULL,
  `end_date` date NOT NULL,
  `status` enum('active','inactive') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'active',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `course_id` (`course_id`),
  KEY `ix_semesters_status` (`status`),
  CONSTRAINT `semesters_ibfk_1` FOREIGN KEY (`course_id`) REFERENCES `courses` (`id`) ON DELETE RESTRICT
) ENGINE=InnoDB AUTO_INCREMENT=9 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `semesters`
--

LOCK TABLES `semesters` WRITE;
/*!40000 ALTER TABLE `semesters` DISABLE KEYS */;
INSERT INTO `semesters` VALUES (8,9,'B.tech CE Sem-1',1,'2026-01-12','2026-07-04','active','2026-12-04 05:11:56','2026-12-04 05:48:35');
/*!40000 ALTER TABLE `semesters` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `students`
--

DROP TABLE IF EXISTS `students`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `students` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `identity_id` bigint unsigned NOT NULL,
  `student_id` varchar(30) COLLATE utf8mb4_unicode_ci NOT NULL,
  `department_id` bigint unsigned NOT NULL,
  `course_id` bigint unsigned NOT NULL,
  `academic_year_id` bigint unsigned NOT NULL,
  `semester_id` bigint unsigned NOT NULL,
  `section_id` bigint unsigned DEFAULT NULL,
  `batch_id` bigint unsigned DEFAULT NULL,
  `admission_date` date NOT NULL,
  `enrollment_status` enum('enrolled','graduated','withdrawn','suspended') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'enrolled',
  `status` enum('active','inactive') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'active',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `identity_id` (`identity_id`),
  UNIQUE KEY `student_id` (`student_id`),
  KEY `fk_student_dept` (`department_id`),
  KEY `fk_student_course` (`course_id`),
  KEY `fk_student_ay` (`academic_year_id`),
  KEY `fk_student_semester` (`semester_id`),
  KEY `fk_student_section` (`section_id`),
  KEY `fk_student_batch` (`batch_id`),
  CONSTRAINT `fk_student_ay` FOREIGN KEY (`academic_year_id`) REFERENCES `academic_years` (`id`),
  CONSTRAINT `fk_student_batch` FOREIGN KEY (`batch_id`) REFERENCES `batches` (`id`),
  CONSTRAINT `fk_student_course` FOREIGN KEY (`course_id`) REFERENCES `courses` (`id`),
  CONSTRAINT `fk_student_dept` FOREIGN KEY (`department_id`) REFERENCES `departments` (`id`),
  CONSTRAINT `fk_student_identity` FOREIGN KEY (`identity_id`) REFERENCES `institutional_identities` (`id`),
  CONSTRAINT `fk_student_section` FOREIGN KEY (`section_id`) REFERENCES `sections` (`id`),
  CONSTRAINT `fk_student_semester` FOREIGN KEY (`semester_id`) REFERENCES `semesters` (`id`)
) ENGINE=InnoDB AUTO_INCREMENT=32 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `students`
--

LOCK TABLES `students` WRITE;
/*!40000 ALTER TABLE `students` DISABLE KEYS */;
/*!40000 ALTER TABLE `students` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `subject_allocations`
--

DROP TABLE IF EXISTS `subject_allocations`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `subject_allocations` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `faculty_id` bigint unsigned NOT NULL,
  `course_subject_id` bigint unsigned NOT NULL,
  `section_id` bigint unsigned NOT NULL,
  `batch_id` bigint unsigned DEFAULT NULL,
  `batch_key` bigint unsigned GENERATED ALWAYS AS (coalesce(`batch_id`,0)) STORED,
  `status` enum('active','inactive') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'active',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_allocation_scope` (`faculty_id`,`course_subject_id`,`section_id`,`batch_key`),
  KEY `ix_allocation_section` (`section_id`),
  KEY `ix_allocation_mapping` (`course_subject_id`),
  KEY `fk_alloc_batch` (`batch_id`),
  CONSTRAINT `fk_alloc_batch` FOREIGN KEY (`batch_id`) REFERENCES `batches` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_alloc_curriculum` FOREIGN KEY (`course_subject_id`) REFERENCES `course_subjects` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_alloc_faculty` FOREIGN KEY (`faculty_id`) REFERENCES `faculty` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_alloc_section` FOREIGN KEY (`section_id`) REFERENCES `sections` (`id`) ON DELETE RESTRICT
) ENGINE=InnoDB AUTO_INCREMENT=12 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `subject_allocations`
--

LOCK TABLES `subject_allocations` WRITE;
/*!40000 ALTER TABLE `subject_allocations` DISABLE KEYS */;
/*!40000 ALTER TABLE `subject_allocations` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `subjects`
--

DROP TABLE IF EXISTS `subjects`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `subjects` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `code` varchar(30) COLLATE utf8mb4_unicode_ci NOT NULL,
  `name` varchar(150) COLLATE utf8mb4_unicode_ci NOT NULL,
  `department_id` bigint unsigned NOT NULL,
  `description` text COLLATE utf8mb4_unicode_ci,
  `credits` decimal(4,1) NOT NULL,
  `subject_type` enum('theory','practical','theory_practical') COLLATE utf8mb4_unicode_ci NOT NULL,
  `status` enum('active','inactive') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'active',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `code` (`code`),
  KEY `ix_subjects_department` (`department_id`),
  KEY `ix_subjects_status` (`status`),
  CONSTRAINT `fk_subjects_department_v2` FOREIGN KEY (`department_id`) REFERENCES `departments` (`id`) ON DELETE RESTRICT
) ENGINE=InnoDB AUTO_INCREMENT=14 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `subjects`
--

LOCK TABLES `subjects` WRITE;
/*!40000 ALTER TABLE `subjects` DISABLE KEYS */;
/*!40000 ALTER TABLE `subjects` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `timetable_entries`
--

DROP TABLE IF EXISTS `timetable_entries`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `timetable_entries` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `allocation_id` bigint unsigned NOT NULL,
  `weekday` tinyint unsigned NOT NULL,
  `start_time` time NOT NULL,
  `end_time` time NOT NULL,
  `room` varchar(120) COLLATE utf8mb4_unicode_ci NOT NULL,
  `session_type` enum('theory','practical') COLLATE utf8mb4_unicode_ci NOT NULL,
  `notes` varchar(500) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `status` enum('active','inactive') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'active',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `effective_from` date DEFAULT NULL,
  `effective_to` date DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_timetable_slot` (`status`,`weekday`,`start_time`,`end_time`),
  KEY `idx_timetable_allocation` (`allocation_id`),
  KEY `idx_timetable_effective` (`effective_from`,`effective_to`),
  CONSTRAINT `fk_timetable_allocation` FOREIGN KEY (`allocation_id`) REFERENCES `subject_allocations` (`id`)
) ENGINE=InnoDB AUTO_INCREMENT=4 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `timetable_entries`
--

LOCK TABLES `timetable_entries` WRITE;
/*!40000 ALTER TABLE `timetable_entries` DISABLE KEYS */;
/*!40000 ALTER TABLE `timetable_entries` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `users`
--

DROP TABLE IF EXISTS `users`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `users` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `identity_id` bigint unsigned NOT NULL,
  `password_hash` varchar(255) COLLATE utf8mb4_unicode_ci NOT NULL,
  `status` enum('active','suspended','disabled') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'active',
  `activated_at` datetime NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `identity_id` (`identity_id`),
  CONSTRAINT `fk_users_identity` FOREIGN KEY (`identity_id`) REFERENCES `institutional_identities` (`id`)
) ENGINE=InnoDB AUTO_INCREMENT=82 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `users`
--

LOCK TABLES `users` WRITE;
/*!40000 ALTER TABLE `users` DISABLE KEYS */;
INSERT INTO `users` VALUES (19,22,'$2b$12$3sdW/J85EtdW93GtuyjNueZUhqpNuhVuLIUw.kro.9tQCG/jm1EEO','active','2026-11-26 13:01:34','2026-11-26 13:01:34','2026-11-26 13:01:34'),(81,152,'$2b$12$8JuCVDpr3GEwSjDRvbFbkelXATPsTn0Unph18aY7Gi98dIiXhFgzW','active','2026-11-30 07:22:18','2026-11-30 07:22:18','2026-11-30 11:05:47');
/*!40000 ALTER TABLE `users` ENABLE KEYS */;
UNLOCK TABLES;
/*!40103 SET TIME_ZONE=@OLD_TIME_ZONE */;

/*!40101 SET SQL_MODE=@OLD_SQL_MODE */;
/*!40014 SET FOREIGN_KEY_CHECKS=@OLD_FOREIGN_KEY_CHECKS */;
/*!40014 SET UNIQUE_CHECKS=@OLD_UNIQUE_CHECKS */;
/*!40101 SET CHARACTER_SET_CLIENT=@OLD_CHARACTER_SET_CLIENT */;
/*!40101 SET CHARACTER_SET_RESULTS=@OLD_CHARACTER_SET_RESULTS */;
/*!40101 SET COLLATION_CONNECTION=@OLD_COLLATION_CONNECTION */;
/*!40111 SET SQL_NOTES=@OLD_SQL_NOTES */;

-- Dump completed on 2026-12-05 16:49:39
