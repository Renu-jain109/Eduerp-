require('dotenv').config();
const mysql = require('mysql2/promise');
const { databaseConfig } = require('./databaseConfig');

const pool = mysql.createPool(databaseConfig());

module.exports = pool;
