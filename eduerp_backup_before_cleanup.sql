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
) ENGINE=InnoDB AUTO_INCREMENT=8 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `academic_years`
--

LOCK TABLES `academic_years` WRITE;
/*!40000 ALTER TABLE `academic_years` DISABLE KEYS */;
INSERT INTO `academic_years` VALUES (1,'2026-2027','2026-05-24','2027-05-30',0,'active','2026-11-26 17:43:38','2026-11-27 05:02:43'),(2,'2026-2028','2026-11-01','2028-11-01',0,'active','2026-11-26 18:07:01','2026-11-28 10:39:25'),(4,'2025-2026','2025-02-27','2026-11-03',0,'active','2026-11-27 03:06:40','2026-11-27 05:00:54'),(5,'2024-2025','2024-07-27','2025-07-27',1,'active','2026-11-27 05:02:35','2026-11-27 05:32:20'),(6,'2028-2029','2028-10-27','2029-10-27',0,'active','2026-11-27 05:23:49','2026-11-28 10:39:25'),(7,'2019-2020','2019-02-27','2020-10-27',0,'active','2026-11-27 05:24:28','2026-11-29 15:34:14');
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
INSERT INTO `activation_codes` VALUES (1,2,'7cfe5c9e76c7bede538d3a4d8c90f79fce5372cb195748a23c25250b3c351bb1','2026-11-26 08:03:13','2026-11-26 07:33:13','2026-11-26 07:33:13'),(2,3,'907bd15840ecd1e90880c4c07fb980f54bd46d7be0d8219a670aaf7b446fccfa','2026-11-26 08:03:13','2026-11-26 07:33:14','2026-11-26 07:33:13'),(3,4,'03ce4fbb5152f48d1d6ada82bdcaf6f1ab751031f0799c613be3c0d1d421d013','2026-11-26 08:03:13','2026-11-26 07:33:14','2026-11-26 07:33:13'),(4,5,'656510557e05711b57f8a7881246d1d99c0fe9d681243ba126ef8ba63fe09173','2026-11-26 08:03:13','2026-11-26 07:33:17','2026-11-26 07:33:13'),(5,5,'fc3358cceeeeb99da7dd5a4cebd0022f4b9a8c96d185d05c8bce81f69a8ed1c4','2026-11-26 07:32:13','2026-11-26 07:33:17','2026-11-26 07:33:13'),(6,6,'f50b6c60c4712eec52f7ef20cd3c87fb25c9f9fa30a3d204c3c429958e9d92a7','2026-11-26 08:03:59','2026-11-26 07:33:59','2026-11-26 07:33:59'),(7,7,'ca23c160257aba3d36f1d04dd30916ab9abb17fc1cf6594267d678cacacc6b08','2026-11-26 08:03:59','2026-11-26 07:34:00','2026-11-26 07:33:59'),(8,8,'fd4ae7496cc178f6ec0e9a8ea88766ae047540c8725a85bbeb588ca865fd1ff5','2026-11-26 08:03:59','2026-11-26 07:34:00','2026-11-26 07:33:59'),(9,9,'5423a766c3ba7d33fcbd90c1af7b42a9e7ad208fd6262cae6bfeb7f3c4a24590','2026-11-26 08:03:59','2026-11-26 07:34:03','2026-11-26 07:33:59'),(10,10,'92cf3b4f603b876ae8c7c06d27c079986b95cd9fa5432531b96f7105e096abb7','2026-11-26 08:03:59',NULL,'2026-11-26 07:33:59'),(11,9,'31152646888a30d8c563ff86cccf356508bd211202ed13abe2417a84904f8697','2026-11-26 07:32:59','2026-11-26 07:34:03','2026-11-26 07:33:59'),(12,11,'238e1516812ef9a40bd9e87096d06ed65b86f792718950303738d18e9dad73ed','2026-11-26 12:20:44','2026-11-26 11:50:45','2026-11-26 11:50:44'),(13,12,'6a85ce8749a19125b5ddf8b801cce8bfa7084877b5da4b476c1193eb67e5e754','2026-11-26 12:20:44','2026-11-26 11:50:45','2026-11-26 11:50:44'),(14,13,'ec0e1bd61995f465e919cb055c1a70d0463ac84853f0b25f18529d92b3341e98','2026-11-26 12:20:44','2026-11-26 11:50:45','2026-11-26 11:50:44'),(15,15,'2743fc3197d4171175e34817478a069ec9eb1dbeedb0b68bcdf5c0a863df8eec','2026-11-26 12:20:44','2026-11-26 11:50:49','2026-11-26 11:50:44'),(16,16,'8c031677e841ecf92e154ca1fbf8a2f8e9f5b0c6664e8a762386aa5f0598c5bf','2026-11-26 12:05:47','2026-11-26 11:50:47','2026-11-26 11:50:47'),(17,15,'6ac75a54510ba81956fa4ec2a65a1742ce1a736bd39a4045160c76a4f4a84966','2026-11-26 12:20:47','2026-11-26 11:50:49','2026-11-26 11:50:47'),(18,17,'ecebd0e4c9ea528d781f43b4e39b34644b71fa87cce24845548a44cada49c1b0','2026-11-26 11:53:02',NULL,'2026-11-26 11:54:02'),(19,1,'bebd30a081819094e19f7479eb11e164d26be2d141334d5f4911e109cc44559a','2026-11-30 16:57:02',NULL,'2026-11-27 11:27:02'),(22,1,'c3a76b0e1968862bb7b2a9d3edc2035b47d53f7d35bfd7d892ad319dead84bf0','2026-11-30 17:05:11',NULL,'2026-11-27 11:35:11'),(23,24,'39b236fdd8fbb53356986909e14499336ed12f3d7d44bd3fcd2acc506d99fc1f','2026-11-30 19:14:55',NULL,'2026-11-27 13:44:55'),(24,24,'d3b1e41ad568b6a54ea9c7343a9e17cc6938d90276632356adc46f6108afcc34','2026-11-30 19:15:48',NULL,'2026-11-27 13:45:48'),(25,24,'b14a586baad8b357252d97920c513b6f80422ec60984241f420b068cad09c57a','2026-11-30 19:17:04',NULL,'2026-11-27 13:47:04'),(28,31,'da267092d4c832ce9f77b77ed2d44f2f4de149204324f6ac9d2d4115fbc65008','2026-12-01 10:52:24','2026-11-28 05:24:38','2026-11-28 05:22:24'),(33,36,'2ddd3e1b03fe9b10739bc4d8058479e62f98c03594bef2b1a7ea2664b5fe5914','2026-11-28 06:19:56','2026-11-28 06:05:07','2026-11-28 06:04:56');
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
) ENGINE=InnoDB AUTO_INCREMENT=40 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `activity_log`
--

LOCK TABLES `activity_log` WRITE;
/*!40000 ALTER TABLE `activity_log` DISABLE KEYS */;
INSERT INTO `activity_log` VALUES (15,19,'Manual test admin','sections-batches','restored',22,'seciton 5','sections batches: seciton 5 restored.','2026-11-28 09:38:06.279'),(16,19,'Manual test admin','academic-years','archived',2,NULL,'academic years archived.','2026-11-28 10:39:13.590'),(17,19,'Manual test admin','academic-years','archived',7,NULL,'academic years archived.','2026-11-28 10:39:13.592'),(18,19,'Manual test admin','academic-years','archived',6,NULL,'academic years archived.','2026-11-28 10:39:13.593'),(19,19,'Manual test admin','academic-years','restored',6,'2028-2029','academic years: 2028-2029 restored.','2026-11-28 10:39:25.193'),(20,19,'Manual test admin','academic-years','restored',7,'BCA - Semester 4','academic years: BCA - Semester 4 restored.','2026-11-28 10:39:25.201'),(21,19,'Manual test admin','academic-years','restored',2,'2026-2028','academic years: 2026-2028 restored.','2026-11-28 10:39:25.217'),(22,19,'Manual test admin','courses','restored',6,'B.Tech in Information Technology','courses: B.Tech in Information Technology restored.','2026-11-28 11:09:07.074'),(23,19,'Manual test admin','departments','updated',5,'Computer Applications','departments: Computer Applications updated.','2026-11-28 15:17:58.044'),(24,19,'Manual test admin','departments','updated',5,'Computer Applications','departments: Computer Applications updated.','2026-11-28 16:35:36.270'),(25,19,'Manual test admin','departments','archived',3,NULL,'departments archived.','2026-11-28 16:35:53.380'),(26,19,'Manual test admin','departments','restored',3,'Electronics and Communication Engineering','departments: Electronics and Communication Engineering restored.','2026-11-28 16:35:56.542'),(27,19,'Manual test admin','departments','archived',1,NULL,'departments archived.','2026-11-28 16:36:25.426'),(28,19,'Manual test admin','departments','archived',3,NULL,'departments archived.','2026-11-28 16:36:25.431'),(29,19,'Manual test admin','departments','restored',1,'Computer Science and Engineerings','departments: Computer Science and Engineerings restored.','2026-11-28 16:36:31.229'),(30,19,'Manual test admin','departments','restored',3,'Electronics and Communication Engineering','departments: Electronics and Communication Engineering restored.','2026-11-28 16:36:33.852'),(39,19,'Manual test admin','academic-years','updated',7,'2019-2020','academic years: 2019-2020 updated.','2026-11-29 15:34:14.320');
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
INSERT INTO `attendance_records` VALUES (12,8,20,'late','2026-11-28 17:25:51','2026-11-29 06:11:50'),(15,9,20,'present','2026-11-29 15:29:01','2026-11-29 15:29:01');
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
INSERT INTO `attendance_sessions` VALUES (8,11,'2026-11-28',19,'2026-11-28 17:25:51','2026-11-28 17:25:51'),(9,11,'2026-09-05',19,'2026-11-29 15:29:01','2026-11-29 15:29:01');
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
INSERT INTO `auth_sessions` VALUES ('035e11560a6f07e902ac159a25dee5de08b8cb70409463ba119ab3abe32455dc',20,'2026-11-27 14:40:39','2026-11-27 19:12:58','2026-11-27 13:40:39'),('03982faa1268e09ba9312f10b7ee4161a25aab1eff772512361705a7a0988c77',19,'2026-11-29 10:36:10',NULL,'2026-11-29 09:36:10'),('085bb1f1247114932501bb2ada06fc5e77b4647c3cae955f970aba6b98f94efe',19,'2026-11-29 16:09:14',NULL,'2026-11-29 15:09:14'),('1550ec6391ec3fa42ad475150ad93865b4ade61637a3f4525ace5ca12f0a4cfb',19,'2026-11-28 15:46:39',NULL,'2026-11-28 14:46:39'),('19beef07762934b1c14dab3cf53d4adbbbe3fdc8ee8284213a859af501a94db6',20,'2026-11-27 18:32:04','2026-11-28 06:10:32','2026-11-27 17:32:04'),('19e70c91e4dc5cd3797fb6a5caad62c2d43079c37a626b3d483b69b6696d4cf6',19,'2026-11-26 18:37:30',NULL,'2026-11-26 17:37:30'),('1ae7a1491181b43b6d5a309b5b63e17597f075fbb0931a143bf6ad9ae543f4f1',48,'2026-11-28 07:05:24','2026-11-28 06:07:11','2026-11-28 06:05:24'),('1e4a4b6a4b9d1ceea01afb8f2e1bf499b62302c8414b892cf786311d97eda863',20,'2026-11-27 12:34:43','2026-11-27 19:12:58','2026-11-27 11:34:43'),('22c6e8646a1ec906d27eb5ea1a1d00774eefe169d543512f768726ac429b617e',18,'2026-11-26 13:30:20',NULL,'2026-11-26 12:30:20'),('2868bf723fd508521e5092cfab3da030a407d89cfcde81128c056f1c4858fa63',19,'2026-11-29 14:44:57',NULL,'2026-11-29 13:44:57'),('2b69fb51f205943875755d435cc1917cfbffc691312f0a87173e89aad2219fdc',19,'2026-11-27 11:11:49',NULL,'2026-11-27 10:11:49'),('2d4358e8e63a5e26692f054e755ffef15f7525ce5ed62b347464ab53d3a54fc6',19,'2026-11-26 16:50:36',NULL,'2026-11-26 15:50:36'),('314fbc50224a0f97e5dfb84662576994afe28d0ebaf8dac549e40ce152b8a176',19,'2026-11-28 10:36:53',NULL,'2026-11-28 09:36:53'),('3499ff4c00d34f71942c5f3d4e221dce836052145f4e3a55da17281ecdb79df0',19,'2026-11-28 05:54:21',NULL,'2026-11-28 04:54:21'),('34fec17e315717441fb2dcc51b914e773afabd470afd008fe409c36c5c367048',19,'2026-11-26 16:17:17',NULL,'2026-11-26 15:17:17'),('3ac0d2bd5a0192814ea33b33e58f6608811820754386a562a0d1f7c421d99dc0',15,'2026-11-26 13:25:53','2026-11-26 12:29:01','2026-11-26 12:25:53'),('3d6f150b3edc59ea2969ab75b35f0ebe47813136d7cf0a9392c080faafb8c2bd',19,'2026-11-26 14:03:52','2026-11-26 13:07:37','2026-11-26 13:03:52'),('40216dead0b72dc98a4bcc5ff1482a603abd569df95a7254b6f944c9eed9f56b',20,'2026-11-27 14:40:53','2026-11-27 19:12:58','2026-11-27 13:40:53'),('404753ec36ae4c37e236bbbcd768fd5ba41e1101ee28324703a26b03d2f611fb',72,'2026-11-28 08:34:29',NULL,'2026-11-28 07:34:29'),('41287c76e0b3403dce9d5a8b1be497fd1fbc4a1107f0e791632539b73132c815',19,'2026-11-29 07:09:34',NULL,'2026-11-29 06:09:34'),('435770dff855897b395c612238532b774749d14fb3ce49bdbda7310e537bd27e',17,'2026-11-26 14:44:25',NULL,'2026-11-26 13:44:25'),('441f211a772c2fd81a2026945ab595530d314d7551ea27604adf0ffb983bcfff',19,'2026-11-27 08:25:04',NULL,'2026-11-27 07:25:04'),('48a47625f983522c362f47f3dabbf87e7ec05758fabf09557d3e3abe7a4c84fe',19,'2026-11-27 16:24:43',NULL,'2026-11-27 15:24:43'),('4994eb012f8b7452537e759292160f8c0bdb2980c1753b045af2d8aa658399e1',20,'2026-11-27 19:13:04','2026-11-28 06:10:32','2026-11-27 18:13:04'),('4d18e24a1deb1a532f76003d2b1880a3ac72dc21ab36cc0b2da3856d639377d2',20,'2026-11-27 12:25:16','2026-11-27 19:12:58','2026-11-27 11:25:16'),('4d22b41a03f0cd06a4dc0118fd799626ac833dd077922fddb3ad14d3173a2806',19,'2026-11-28 18:48:28',NULL,'2026-11-28 17:48:28'),('554a3e28b33c291f24291ff7c3fa4c38186e60212e006ec78f2f74bb90719566',19,'2026-11-28 11:37:03',NULL,'2026-11-28 10:37:03'),('65adfbba720d3bf6cab877c6640ec0044e9b7fb689e7b9f7896feede1fa5eb2d',20,'2026-11-27 19:11:24','2026-11-28 06:10:32','2026-11-27 18:11:24'),('6ad3dd4821e05849b9d8f2490a87978624509e2e33e07bcc473b73af49248b3e',17,'2026-11-26 14:49:12',NULL,'2026-11-26 13:49:12'),('71ac2bda823b760c98d53853865a2d67f8b018a1423892de5d9b3d23258c772f',20,'2026-11-27 12:33:16','2026-11-27 19:12:58','2026-11-27 11:33:16'),('761b2004c58884310dd35ccc76387466e94890c9ae7bcf262c617a5653062ae5',19,'2026-11-27 06:16:33',NULL,'2026-11-27 05:16:33'),('779be0b1fe88278fc52464ed9b823873ae6bb17974dcdf9dbe0bd53836998e7a',20,'2026-11-27 16:30:01','2026-11-27 21:17:05','2026-11-27 15:30:01'),('8357a2cc6a1d8694fc94b95f8aef349eddbeefa429c01f3a142ad2ac20551ca5',15,'2026-11-26 13:24:39','2026-11-26 12:24:47','2026-11-26 12:24:39'),('85c67e4577ed29631baf51414017cc778f99047af173cbcd45c1cb9801c016ea',19,'2026-11-26 19:46:51',NULL,'2026-11-26 18:46:51'),('8ced04259d59005ebecf288a003a82baa32e6f7740adc123a637ffe3f3a654c8',19,'2026-11-27 05:08:27',NULL,'2026-11-27 04:08:27'),('8fdfd5b9db557cea92230929da9dec57d3ecf80f985880f883aefa508d89ad15',19,'2026-11-28 08:01:07',NULL,'2026-11-28 07:01:07'),('915466da20527162dc23fbc4a3f956417ecfca35823d32db520d660b8d847d08',19,'2026-11-27 18:05:26',NULL,'2026-11-27 17:05:26'),('972389062422b554c6746507b79e7444c26f2143ff358ad117d59dc99101adce',19,'2026-11-27 19:11:24',NULL,'2026-11-27 18:11:24'),('97378ce53215e7bd10825f36837ebed895784b5092fede3f2964b2a57e76d661',11,'2026-11-26 12:50:46',NULL,'2026-11-26 11:50:46'),('9831d276f7cae8c5d19e8041ca956e835741baec34be700ffd166d16224aca0e',19,'2026-11-28 21:00:23',NULL,'2026-11-28 20:00:23'),('98887973839b07ff9f7adac727c92f8ca185493ff9b47ae2b37e63dc04036423',10,'2026-11-26 12:50:46','2026-11-26 11:50:49','2026-11-26 11:50:46'),('9b7bc3d95a34fbd51690bca243b6f8fed5ae39421eb55b1e5f544c1c475d5734',72,'2026-11-28 08:26:40',NULL,'2026-11-28 07:26:40'),('9e0ff7393896f708cc28b6d8a771ccaff4748a37c2e3de8944c90ba8d9169019',20,'2026-11-27 12:25:29','2026-11-27 19:12:58','2026-11-27 11:25:29'),('a033b05d26958c78ae2f7993dd9fe4bcc6bfc440878156847bce2c9c8a25270f',19,'2026-11-28 17:30:31',NULL,'2026-11-28 16:30:31'),('a3359d3436963abc72df30845f0e2f7d14b1324eb7edcfd1172cf1b376559bf2',15,'2026-11-26 14:48:45','2026-11-26 13:49:04','2026-11-26 13:48:45'),('a68fc5a3331f91b25b1259783bf0ffa6824b990dae06b6df26c6e6722d5f2bb4',17,'2026-11-26 13:29:20','2026-11-26 12:29:23','2026-11-26 12:29:20'),('aa857cdafe2ebdb3add93e0787b3411d3b44703cf8e503637ce031db205d5b8d',20,'2026-11-27 14:44:04','2026-11-27 21:17:05','2026-11-27 13:44:04'),('ad430117adc1824b46e2411576572876b91e2f5a108e62fe6b6949af13d03a45',20,'2026-11-27 12:35:11','2026-11-27 19:12:58','2026-11-27 11:35:11'),('addd265ca2b41a7b08fb23c8e99a2a2f29f443bbffa9c8e1a1f034df59b01b24',20,'2026-11-27 12:27:02','2026-11-27 19:12:58','2026-11-27 11:27:02'),('ae1c6d08bacbee6cc134e43cc348c7c987c6ed9581a869615cfde3a2b45bf2fc',16,'2026-11-26 13:21:51',NULL,'2026-11-26 12:21:51'),('afd85fcd1299b304cc3e9a67b96536ed86a1ff7ecd5604516c0193d4226755e3',20,'2026-11-27 19:39:40','2026-11-28 06:10:32','2026-11-27 18:39:40'),('b59ee6d103ebb8c6d3d1f69f5c857bceccf53dc7c012ba189f41871d7ff2028c',9,'2026-11-26 12:50:47','2026-11-28 06:10:51','2026-11-26 11:50:47'),('b97ad2b006065daafb514908993cb517b9c82b70348fb9d4e3d5c010a039e448',20,'2026-11-27 19:35:09','2026-11-28 06:10:32','2026-11-27 18:35:09'),('b9eb1cebab22e0a02301592a5e89aa0dfa02b0fdff556304e62001db75a99fc3',19,'2026-11-28 14:45:53',NULL,'2026-11-28 13:45:53'),('bd2b75416139f082609769922e6d7121caf7bcdb985892037de805c847b5da3e',19,'2026-11-28 14:21:01',NULL,'2026-11-28 13:21:01'),('c362c3ee5a9f35b11523045e66b1363d0228bf8c70380f79a0eba163d5d8538a',19,'2026-11-26 16:55:35',NULL,'2026-11-26 15:55:35'),('caccd699df74795d5bd7d2259d7e2b2f265e33c386619f2eb727671ecc73a253',19,'2026-11-27 07:56:28',NULL,'2026-11-27 06:56:28'),('cadc344273b105e391bf61c0710dd6525065b87f0c6eb1c80eac369274c25dae',48,'2026-11-28 07:07:47','2026-11-28 06:07:52','2026-11-28 06:07:47'),('cc330a9d74cee77609bf9d3d9ab0b2d68b5dce2bf0a959367b9e5e27565a9d1c',19,'2026-11-26 16:26:57',NULL,'2026-11-26 15:26:57'),('d5f87142baf9561eeb0820c6f8052abfae7c865d6498082d6bc9d02f83e9a7f5',19,'2026-11-26 17:09:04',NULL,'2026-11-26 16:09:04'),('da31bcd3c06b328411be95cfe3921679e07c96c4413b93a18a5147affbbdf7dd',19,'2026-11-28 08:42:18',NULL,'2026-11-28 07:42:18'),('dfed19d3dc70dea4abbd8935f1631d9dc11e6e47160fca945784689bc430b8cf',19,'2026-11-27 20:12:16',NULL,'2026-11-27 19:12:16'),('e907895c20287672a4b18968caadfafd708f59e4a80e31c2dc25018b1e31d3f8',15,'2026-11-26 14:40:46',NULL,'2026-11-26 13:40:46'),('ea0032732e5ebae636d1fe0f1db0ec849461d15ac8468a33960c92558cf5c4f6',72,'2026-11-28 08:26:21',NULL,'2026-11-28 07:26:21'),('eb31908f14411ef18ab60f3741c5848186fd208158184dd2faa990d64f5d8639',19,'2026-11-27 14:46:43',NULL,'2026-11-27 13:46:43'),('eba28a98842eca3cdd2f0b7094e8eb88ee83491b33d923edfafd9e1467ac58a8',19,'2026-11-27 04:00:09',NULL,'2026-11-27 03:00:09'),('ec1399570b3885b560d04e15923f08dc6e4257da227c69f17742e2dcfe7d66b9',19,'2026-11-27 09:27:41',NULL,'2026-11-27 08:27:41'),('ed3fd1c747f9785e78b57b45fc109bd05a4c5fd4c73a56adfc129b97a8aac656',19,'2026-11-28 06:59:17',NULL,'2026-11-28 05:59:17'),('f3260ee737eb2ccb0b798faef2496b6a000d3c56f0c198fd653ea909411e4be8',19,'2026-11-29 05:48:37',NULL,'2026-11-29 04:48:37'),('f90bd96c1c9d587e9714fbf71e61d08f0b5af71faf5ea1d35b1dcfdbecb46bea',19,'2026-11-27 14:36:58','2026-11-27 13:45:57','2026-11-27 13:36:58'),('fc85efe1238ff8ea433e78f888ebbc8db9ced236327cd27a1dfa847819a0bd63',12,'2026-11-26 12:50:46',NULL,'2026-11-26 11:50:46'),('fe144f58fb5b92178750f42e5b60f148016813d4cb16b3d0c27210a9473619a0',19,'2026-11-27 14:48:25',NULL,'2026-11-27 13:48:25'),('ffd950f4361b3b2c15d8b0bd801482bc6f3743384a7eadcb322d9dfe3a0eb7be',19,'2026-11-28 19:55:57',NULL,'2026-11-28 18:55:57');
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
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_batches_section_name` (`name`,`section_id`),
  KEY `section_id` (`section_id`),
  KEY `ix_batches_status` (`status`),
  CONSTRAINT `batches_ibfk_1` FOREIGN KEY (`section_id`) REFERENCES `sections` (`id`) ON DELETE RESTRICT
) ENGINE=InnoDB AUTO_INCREMENT=15 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `batches`
--

LOCK TABLES `batches` WRITE;
/*!40000 ALTER TABLE `batches` DISABLE KEYS */;
INSERT INTO `batches` VALUES (8,'Batch A1',20,'active','2026-11-27 18:43:00','2026-11-27 18:43:00'),(9,'Batch A2',20,'active','2026-11-27 18:43:14','2026-11-27 18:43:14'),(10,'Batch B1',21,'active','2026-11-27 18:43:25','2026-11-27 18:43:25'),(11,'Batch B2',21,'active','2026-11-27 18:43:36','2026-11-27 18:56:31'),(12,'Batch 5',22,'inactive','2026-11-27 18:59:29','2026-11-27 19:00:11');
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
INSERT INTO `course_subjects` VALUES (6,2,4,12,1,'active','2026-11-27 19:03:06','2026-11-27 19:07:40'),(7,1,2,12,1,'active','2026-11-27 19:06:30','2026-11-27 19:06:30');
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
  `description` text COLLATE utf8mb4_unicode_ci,
  `status` enum('active','inactive') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'active',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `code` (`code`),
  KEY `department_id` (`department_id`),
  KEY `ix_courses_status` (`status`),
  CONSTRAINT `courses_ibfk_1` FOREIGN KEY (`department_id`) REFERENCES `departments` (`id`) ON DELETE RESTRICT
) ENGINE=InnoDB AUTO_INCREMENT=8 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `courses`
--

LOCK TABLES `courses` WRITE;
/*!40000 ALTER TABLE `courses` DISABLE KEYS */;
INSERT INTO `courses` VALUES (1,'MCA','Master Of Computer Appilications',5,'master',2,4,'Postgraduate program focusing on software development, computer applications, database management and modern computing technologies.','active','2026-11-27 07:44:06','2026-11-27 07:44:06'),(2,'BCA','Bachelor of Computer Applications',5,'bachelor',3,6,NULL,'active','2026-11-27 07:45:16','2026-11-27 07:45:16'),(3,'BTECH-CSE','B.Tech in Computer Science',1,'bachelor',4,9,'','inactive','2026-11-27 07:45:56','2026-11-27 07:50:17'),(4,'BTECH-ME','B.Tech in Mechanical Engineering',4,'bachelor',4,8,NULL,'active','2026-11-27 07:46:23','2026-11-27 07:46:23'),(5,'MBA','Master of Business Administration',6,'master',2,2,NULL,'active','2026-11-27 07:46:50','2026-11-27 07:46:50'),(6,'BTECH-IT','B.Tech in Information Technology',2,'bachelor',4,8,NULL,'active','2026-11-27 07:47:50','2026-11-28 11:09:07');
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
) ENGINE=InnoDB AUTO_INCREMENT=13 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `departments`
--

LOCK TABLES `departments` WRITE;
/*!40000 ALTER TABLE `departments` DISABLE KEYS */;
INSERT INTO `departments` VALUES (1,'CSE','Computer Science and Engineerings','Department of Computer Science and Engineering, offering undergraduate and postgraduate programs in computing, software development, and emerging technologies.','active','2026-11-27 07:27:29','2026-11-28 16:36:31',NULL,NULL,NULL),(2,'IT','Information Technology','Focuses on information systems, networking, cybersecurity and software technologies.','active','2026-11-27 07:29:49','2026-11-27 07:29:49',NULL,NULL,NULL),(3,'ECE','Electronics and Communication Engineering','Focuses on electronics, communication systems and embedded technologies.','active','2026-11-27 07:30:41','2026-11-28 16:36:33',NULL,NULL,NULL),(4,'ME','Mechanical Engineering','Offers programs in mechanical design, manufacturing and thermal engineering.','active','2026-11-27 07:31:27','2026-11-27 07:31:27',NULL,NULL,NULL),(5,'CA','Computer Applications','Offers undergraduate and postgraduate programs in programming, application development and computer science.','active','2026-11-27 07:31:56','2026-11-28 16:35:36',9,'aarushijain914@gmail.com',NULL),(6,'MS','Management Studies','Offers programs in business administration, finance, marketing and human resource management.','active','2026-11-27 07:32:18','2026-11-27 07:32:18',NULL,NULL,NULL);
/*!40000 ALTER TABLE `departments` ENABLE KEYS */;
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
  PRIMARY KEY (`id`),
  UNIQUE KEY `identity_id` (`identity_id`),
  UNIQUE KEY `faculty_code` (`faculty_code`),
  KEY `ix_faculty_department` (`department_id`),
  KEY `ix_faculty_status` (`status`),
  CONSTRAINT `fk_faculty_department_v2` FOREIGN KEY (`department_id`) REFERENCES `departments` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_faculty_identity_v2` FOREIGN KEY (`identity_id`) REFERENCES `institutional_identities` (`id`) ON DELETE RESTRICT
) ENGINE=InnoDB AUTO_INCREMENT=23 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `faculty`
--

LOCK TABLES `faculty` WRITE;
/*!40000 ALTER TABLE `faculty` DISABLE KEYS */;
INSERT INTO `faculty` VALUES (8,93,'FAC-6014E16DBE8ADDD0',5,'Assistant Professor','BCA,MCA','2026-07-09','on_leave','active','2026-11-28 05:03:05','2026-11-28 05:17:14'),(9,94,'FAC-531272052117E981',5,'Assistant Professor','BCA,MCA','2026-09-08','active','active','2026-11-28 05:15:22','2026-11-28 05:16:13');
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
) ENGINE=InnoDB AUTO_INCREMENT=152 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `institutional_identities`
--

LOCK TABLES `institutional_identities` WRITE;
/*!40000 ALTER TABLE `institutional_identities` DISABLE KEYS */;
INSERT INTO `institutional_identities` VALUES (1,2,'PHASE1-TEST-590e03ae1ab878d13710',NULL,NULL,'Phase 1 verification student','active','2026-11-26 07:32:44','2026-11-26 07:32:44'),(2,2,'PHASE1-TEST-student-c27290095b36f82a','student-c27290095b36f82a@example.invalid',NULL,'Phase 1 verification student','active','2026-11-26 07:33:13','2026-11-26 07:33:13'),(3,3,'PHASE1-TEST-faculty-c27290095b36f82a','faculty-c27290095b36f82a@example.invalid',NULL,'Phase 1 verification faculty','inactive','2026-11-26 07:33:13','2026-11-26 07:33:17'),(4,4,'PHASE1-TEST-parent-c27290095b36f82a','parent-c27290095b36f82a@example.invalid','9901401141976','Phase 1 verification parent','active','2026-11-26 07:33:13','2026-11-26 07:33:13'),(5,2,'PHASE1-TEST-race-c27290095b36f82a','race-c27290095b36f82a@example.invalid',NULL,'Phase 1 verification race','active','2026-11-26 07:33:13','2026-11-26 07:33:13'),(6,2,'PHASE1-TEST-student-f6353a5a826ed4c9','student-f6353a5a826ed4c9@example.invalid',NULL,'Phase 1 verification student','active','2026-11-26 07:33:59','2026-11-26 07:33:59'),(7,3,'PHASE1-TEST-faculty-f6353a5a826ed4c9','faculty-f6353a5a826ed4c9@example.invalid',NULL,'Phase 1 verification faculty','inactive','2026-11-26 07:33:59','2026-11-26 07:34:04'),(8,4,'PHASE1-TEST-parent-f6353a5a826ed4c9','parent-f6353a5a826ed4c9@example.invalid',NULL,'Phase 1 verification parent','active','2026-11-26 07:33:59','2026-11-26 07:33:59'),(9,2,'PHASE1-TEST-race-f6353a5a826ed4c9','race-f6353a5a826ed4c9@example.invalid',NULL,'Phase 1 verification race','active','2026-11-26 07:33:59','2026-11-26 07:33:59'),(10,4,'PHASE1-TEST-unverified-f6353a5a826ed4c9','unverified-f6353a5a826ed4c9@example.invalid',NULL,'Phase 1 verification unverified','active','2026-11-26 07:33:59','2026-11-26 07:33:59'),(11,2,'PHASE2-TEST-student-8bc7a3d1764de826','student-8bc7a3d1764de826@example.invalid',NULL,'Phase 2 verification student','active','2026-11-26 11:50:44','2026-11-26 11:50:44'),(12,3,'PHASE2-TEST-faculty-8bc7a3d1764de826','faculty-8bc7a3d1764de826@example.invalid',NULL,'Phase 2 verification faculty','active','2026-11-26 11:50:44','2026-11-26 11:50:44'),(13,4,'PHASE2-TEST-parent-8bc7a3d1764de826','parent-8bc7a3d1764de826@example.invalid',NULL,'Phase 2 verification parent','inactive','2026-11-26 11:50:44','2026-11-26 11:50:49'),(14,1,'PHASE2-TEST-admin-8bc7a3d1764de826','admin-8bc7a3d1764de826@example.invalid',NULL,'Phase 2 verification admin','active','2026-11-26 11:50:44','2026-11-26 11:50:44'),(15,2,'PHASE2-TEST-race-8bc7a3d1764de826','race-8bc7a3d1764de826@example.invalid',NULL,'Phase 2 verification race','active','2026-11-26 11:50:44','2026-11-26 11:50:44'),(16,2,'PHASE2-TEST-issue-8bc7a3d1764de826','issue-8bc7a3d1764de826@example.invalid',NULL,'Phase 2 verification issue','active','2026-11-26 11:50:44','2026-11-26 11:50:44'),(17,2,'PHASE2-TEST-negative-88e8e434ff614696',NULL,NULL,'Phase 2 negative test','active','2026-11-26 11:54:02','2026-11-26 11:54:02'),(18,2,'PHASE2-TEST-student-33359c35771a6eba',NULL,NULL,'Manual test student','active','2026-11-26 12:04:41','2026-11-26 12:04:41'),(19,2,'PHASE2-TEST-rate-e4c516fd9f0d459c',NULL,NULL,'Rate limit test student','active','2026-11-26 12:21:50','2026-11-26 12:21:50'),(20,3,'PHASE2-TEST-faculty-811fbb2945e75ff0',NULL,NULL,'Manual test faculty','active','2026-11-26 12:28:50','2026-11-26 12:28:50'),(21,4,NULL,'phase2-6fa972499b24c0d2@example.invalid',NULL,'Manual test parent','active','2026-11-26 12:29:58','2026-11-26 12:29:58'),(22,1,'PHASE2-TEST-admin-f2692ace9c54fa7a','phase2-admin-f2692ace9c54fa7a@example.invalid',NULL,'Manual test admin','active','2026-11-26 13:01:34','2026-11-26 13:01:34'),(23,1,NULL,'test-api-a6de1d33@example.invalid',NULL,'API Test Admin','active','2026-11-27 11:22:41','2026-11-27 11:22:41'),(24,4,NULL,'testparent-api-1795778716458@example.invalid','9000000002','Test Parent API Updated','active','2026-11-27 11:25:16','2026-11-27 11:25:16'),(31,2,'STU2024001','apistudent1795779311641@example.invalid','9900000001','API Test Student Updated','active','2026-11-27 11:35:11','2026-11-27 11:35:11'),(32,4,NULL,'apiparent1795779311774@example.invalid','9900000002','API Test Parent Updated','active','2026-11-27 11:35:11','2026-11-27 11:35:11'),(33,4,NULL,'janedoe123@example.com','9879458395','Jane Doe','active','2026-11-27 13:40:07','2026-11-27 13:40:07'),(34,2,'STU2025001','aarushijain914@gmail.com','+919811766533','Aarushi jain','active','2026-11-27 15:26:03','2026-11-27 15:26:03'),(35,4,NULL,'arunjain232@example.com','7065877400','Arun Jain','active','2026-11-27 17:19:02','2026-11-27 17:19:20'),(36,2,'STU2024002','fixtest1795800724459@example.invalid',NULL,'Fix Test Student 1795800724459','active','2026-11-27 17:32:04','2026-11-27 17:32:04'),(37,4,NULL,'rajeshsharma@example.com','9000000101','Rajesh Sharma','active','2026-11-27 17:33:00','2026-11-27 17:33:00'),(38,4,NULL,'sunitaverma@example.com','9000000102','Sunita Verma','active','2026-11-27 17:33:29','2026-11-27 17:33:29'),(39,4,NULL,'amitgupta@example.com','9000000103','Amit Gupta','active','2026-11-27 17:33:57','2026-11-27 17:33:57'),(40,4,NULL,'nehaagarwal@example.com','9000000104','Neha Agarwal','active','2026-11-27 17:34:17','2026-11-27 17:34:17'),(41,4,NULL,'sanjaysingh@example.com','9000000105','Sanjay Singh','active','2026-11-27 17:34:48','2026-11-27 17:34:48'),(42,4,NULL,'priyamehta@example.com','9000000106','Priya Mehta','active','2026-11-27 17:35:07','2026-11-27 17:35:07'),(43,4,NULL,'vikramsaxena@example.com','9000000107','Vikram Saxena','active','2026-11-27 17:35:30','2026-11-27 17:35:30'),(67,2,'STU2026001','mahijain914@gmail.com','8934920342','Mahi jain','active','2026-11-27 18:14:13','2026-11-27 18:15:02'),(75,4,NULL,NULL,NULL,'vikram saxena','active','2026-11-27 18:30:55','2026-11-27 18:30:55'),(85,2,'STU2026002','srishtijain923@gmail.com','8958302325','Srishti Jain','active','2026-11-27 18:44:48','2026-11-27 18:44:48'),(93,3,'FAC-6014E16DBE8ADDD0','manishasharma1232@example.com','9853253480','Manisha Sharma','active','2026-11-28 05:03:05','2026-11-28 05:03:05'),(94,3,'FAC-531272052117E981','manishasharma1234@example.com','09811766533','Manisha Sharma','active','2026-11-28 05:15:22','2026-11-28 05:16:13'),(143,1,NULL,'test-tasks-5cc9cec6@example.invalid',NULL,'Task Test Admin','active','2026-11-28 07:25:51','2026-11-28 07:25:51');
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
INSERT INTO `parent_student_relationships` VALUES (4,2,'2026-11-26 07:33:13'),(8,6,'2026-11-26 07:33:59'),(13,11,'2026-11-26 11:50:44'),(21,18,'2026-11-26 12:29:58'),(75,31,'2026-11-27 19:10:27'),(75,34,'2026-11-27 19:10:23');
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
INSERT INTO `parents` VALUES (1,24,'PAR2026001','active','2026-11-27 11:25:16','2026-11-27 11:25:16'),(3,32,'PAR2026002','active','2026-11-27 11:35:11','2026-11-27 11:35:11'),(4,33,'PAR2026003','inactive','2026-11-27 13:40:07','2026-11-27 15:29:04'),(5,35,'PAR2026004','active','2026-11-27 17:19:02','2026-11-27 17:19:35'),(6,37,'PAR2026005','active','2026-11-27 17:33:00','2026-11-27 17:33:00'),(7,38,'PAR2026006','active','2026-11-27 17:33:29','2026-11-27 17:33:29'),(8,39,'PAR2026007','active','2026-11-27 17:33:57','2026-11-27 17:33:57'),(9,40,'PAR2026008','active','2026-11-27 17:34:17','2026-11-27 17:34:17'),(10,41,'PAR2026009','active','2026-11-27 17:34:48','2026-11-27 17:34:48'),(11,42,'PAR2026010','active','2026-11-27 17:35:07','2026-11-27 17:35:07'),(12,43,'PAR2026011','active','2026-11-27 17:35:30','2026-11-27 17:35:30'),(13,75,'PAR2026012','active','2026-11-27 18:30:55','2026-11-27 18:32:00');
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
) ENGINE=InnoDB AUTO_INCREMENT=23 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `sections`
--

LOCK TABLES `sections` WRITE;
/*!40000 ALTER TABLE `sections` DISABLE KEYS */;
INSERT INTO `sections` VALUES (20,'Section A',2,1,4,'active','2026-11-27 18:42:10','2026-11-27 18:42:10'),(21,'Section B',2,1,4,'active','2026-11-27 18:42:35','2026-11-27 18:42:35'),(22,'seciton 5',2,1,4,'active','2026-11-27 18:52:38','2026-11-28 09:38:06');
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
) ENGINE=InnoDB AUTO_INCREMENT=8 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `semesters`
--

LOCK TABLES `semesters` WRITE;
/*!40000 ALTER TABLE `semesters` DISABLE KEYS */;
INSERT INTO `semesters` VALUES (1,1,'MCA Semester 1',1,'2026-07-01','2026-12-31','inactive','2026-11-27 08:28:33','2026-11-27 10:23:33'),(2,1,'MCA Semester 2',2,'2027-01-01','2027-06-20','active','2026-11-27 08:29:47','2026-11-27 08:29:47'),(3,1,'MCA Semester 3',3,'2027-07-01','2027-12-31','active','2026-11-27 08:30:24','2026-11-27 08:30:24'),(4,2,'BCA Semester 1',1,'2026-07-01','2026-12-31','active','2026-11-27 08:31:03','2026-11-27 10:19:55'),(5,2,'BCA Semester 2',2,'2027-01-01','2027-06-30','active','2026-11-27 10:18:21','2026-11-27 10:18:21'),(6,1,'MCA Semester 4',4,'2028-01-01','2028-06-30','active','2026-11-27 10:19:28','2026-11-27 10:19:28');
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
INSERT INTO `students` VALUES (3,31,'STU2024001',5,1,5,2,NULL,NULL,'2024-06-15','enrolled','active','2026-11-27 11:35:11','2026-11-27 11:35:11'),(4,34,'STU2025001',5,2,4,4,NULL,NULL,'2025-02-01','enrolled','active','2026-11-27 15:26:03','2026-11-27 17:12:18'),(5,36,'STU2024002',5,2,5,4,NULL,NULL,'2024-08-01','enrolled','active','2026-11-27 17:32:04','2026-11-27 17:32:04'),(6,67,'STU2026001',5,2,1,4,NULL,NULL,'2026-09-02','enrolled','active','2026-11-27 18:14:13','2026-11-27 18:15:18'),(20,85,'STU2026002',5,2,1,4,20,8,'2026-08-09','enrolled','active','2026-11-27 18:44:48','2026-11-27 18:44:48');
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
INSERT INTO `subject_allocations` (`id`, `faculty_id`, `course_subject_id`, `section_id`, `batch_id`, `status`, `created_at`, `updated_at`) VALUES (11,9,6,20,8,'active','2026-11-28 17:17:13','2026-11-28 17:17:13');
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
INSERT INTO `subjects` VALUES (12,'English -001','English',5,'english ',50.0,'theory','active','2026-11-27 19:02:51','2026-11-27 19:04:51');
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
INSERT INTO `timetable_entries` VALUES (3,11,1,'10:00:00','11:00:00','Room','theory',NULL,'active','2026-11-29 05:07:23','2026-11-29 05:07:23','2026-11-30','2026-12-05');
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
) ENGINE=InnoDB AUTO_INCREMENT=81 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `users`
--

LOCK TABLES `users` WRITE;
/*!40000 ALTER TABLE `users` DISABLE KEYS */;
INSERT INTO `users` VALUES (1,2,'$2b$12$6q6YpOXvTCKNTNpxHCvlZuB2mahW6GnV3FI1VspMIexUEGXyZD/j2','suspended','2026-11-26 07:33:13','2026-11-26 07:33:13','2026-11-26 07:33:17'),(2,3,'$2b$12$8WMV6q/OMDARGhHWSslXa.DTWWxbJEvl70QK94EKXajUWTOAGZ0xu','active','2026-11-26 07:33:14','2026-11-26 07:33:14','2026-11-26 07:33:14'),(3,4,'$2b$12$YaAGjLjtT2xMm93jct1gPum/QCj/Tkpza8BN.SR3LFTPq1nfIl0Te','active','2026-11-26 07:33:14','2026-11-26 07:33:14','2026-11-26 07:33:14'),(4,5,'$2b$12$u3U5yyJdxWTgxHWIUeA6T.j5swxNRC5jajWrzUD0cdgsCyrqi03I2','active','2026-11-26 07:33:17','2026-11-26 07:33:17','2026-11-26 07:33:17'),(5,6,'$2b$12$.ebLJM57sDB3dUoudo7Gte4ZQKQgVWaFoTKyK2qEdYiMUm5TU2Vwe','suspended','2026-11-26 07:33:59','2026-11-26 07:33:59','2026-11-26 07:34:04'),(6,7,'$2b$12$PYCTuFHUCK6L50VD0heKduQdTjHXW3FF2qwGpo5xvlOZqATjxsvae','active','2026-11-26 07:34:00','2026-11-26 07:34:00','2026-11-26 07:34:00'),(7,8,'$2b$12$XIcWTmju1eUNNCDVEoNkDOSI7lZmv/lANzDDTe7c.RnZunphvsbHe','active','2026-11-26 07:34:00','2026-11-26 07:34:00','2026-11-26 07:34:00'),(8,9,'$2b$12$eoz3WJ2wOsQR87bLhhlwAeTTQsC.mkYeQqLtVIyLBv34jpIr0yXy.','active','2026-11-26 07:34:03','2026-11-26 07:34:03','2026-11-26 07:34:03'),(9,14,'$2b$12$QfYRFj.SWIx7Um/gJaVdcuJeNfy0w0SEKkUjEzRyz2qqOxcAACx8K','suspended','2026-11-26 11:50:44','2026-11-26 11:50:44','2026-11-28 06:10:51'),(10,11,'$2b$12$qkTdBVF7a/1G90HGJFvgg.XRJXShXpuAVHBvXsYIpIU1eHodOccja','active','2026-11-26 11:50:45','2026-11-26 11:50:45','2026-11-26 11:50:45'),(11,12,'$2b$12$qaJSJRE6FUVQdGPlsxsiaOXgoVRqqxBlQ3RtHMr1mcW8rxEXllTiS','suspended','2026-11-26 11:50:45','2026-11-26 11:50:45','2026-11-26 11:50:49'),(12,13,'$2b$12$/rb3eQyRLcVIaHv.WLCWreMpp5G09NWAUd1K4CMelcW1BxBKhSPJW','active','2026-11-26 11:50:45','2026-11-26 11:50:45','2026-11-26 11:50:45'),(13,16,'$2b$12$hKTPHDu/XsjJX/LywjcSMecaKzBv8Q8yzaTGJTzWGoKd6zileU956','active','2026-11-26 11:50:47','2026-11-26 11:50:47','2026-11-26 11:50:47'),(14,15,'$2b$12$npYyiKXtvgfyvdAmVVod7.v7Wd5JG9FG8vCflyCu.wUctj6Zxm9ey','active','2026-11-26 11:50:49','2026-11-26 11:50:49','2026-11-26 11:50:49'),(15,18,'$2b$12$.eTr1OfPxsf3LKZmy9AqkeGbopJOknHMNSwclRzXKIisAL/JicZWm','active','2026-11-26 12:04:42','2026-11-26 12:04:42','2026-11-26 12:04:42'),(16,19,'$2b$12$RBFSA0B9mTShjP8k5q8SHuGIxlZPd88sR31XaT3y4nVExfcHBMdfS','active','2026-11-26 12:21:51','2026-11-26 12:21:51','2026-11-26 12:21:51'),(17,20,'$2b$12$quyoXxV8B8U1XrocAWBQFOEDp4OWYZvZkYPf52T2SJusSArmZ.sZe','active','2026-11-26 12:28:50','2026-11-26 12:28:50','2026-11-26 12:28:50'),(18,21,'$2b$12$t4dYQsO2QWjVQDkoa0oLEOkcgZMbop6g8aYFJMAbgnZoT/067R7de','active','2026-11-26 12:29:58','2026-11-26 12:29:58','2026-11-26 12:29:58'),(19,22,'$2b$12$3sdW/J85EtdW93GtuyjNueZUhqpNuhVuLIUw.kro.9tQCG/jm1EEO','active','2026-11-26 13:01:34','2026-11-26 13:01:34','2026-11-26 13:01:34'),(20,23,'$2b$12$j5RlYk1hBjc5uO5WbZKLu.TP3FForOzOdnK1yKmCaX9nO85n74vzi','suspended','2026-11-27 11:22:41','2026-11-27 11:22:41','2026-11-28 06:10:32'),(40,31,'$2b$12$orVJ0SkiRLBikM.bpfiHx.dmx5rRpjNg47MQ3Fb8jyyn1TqKtcXEm','active','2026-11-28 05:24:38','2026-11-28 05:24:38','2026-11-28 05:24:38'),(48,36,'$2b$12$XnupGoYX84vfHN1uu2/0kedWe0IT5WW2bb..INo547lAE/rEBnA3O','suspended','2026-11-28 06:05:07','2026-11-28 06:05:07','2026-11-28 06:08:08'),(72,143,'$2b$12$zABN4tFbSAnBdfnZ788ime7BZr3ImphA6IOeaabnjjfc6mnwW1VNu','active','2026-11-28 07:25:51','2026-11-28 07:25:51','2026-11-28 07:25:51');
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

-- Dump completed on 2026-11-29 21:10:07
