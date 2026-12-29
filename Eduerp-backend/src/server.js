require('dotenv').config();

const app = require('./app');
const db = require('./config/db');

const PORT = process.env.PORT || 3000;

async function startServer() {
    try {
        require('./middleware/session').secret();
        await db.query('SELECT 1');
        try { await db.query('SELECT id FROM auth_sessions LIMIT 0'); } catch (e) { console.warn('auth_sessions table not present, continuing'); }
        console.log('MySQL connected successfully');

        app.listen(PORT, () => {
            console.log(`EduERP server running on http://localhost:${PORT}`);
            require('./services/systemBackup.service').startScheduler();
        });
    } catch (error) {
        console.error('Database connection failed:', error.message);
        process.exit(1);
    }
}

// Vercel invokes the exported Express application; it does not run a persistent
// listener or an in-process backup scheduler.
if (require.main === module && !process.env.VERCEL) startServer();

module.exports = app;
