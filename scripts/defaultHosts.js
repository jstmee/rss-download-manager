const { connect } = require("./profile");
const hosts = [
  {
    "code": "cloudfam",
    "name": "Cloudfam",
    "enabled": true,
    "automaticDownloadEnabled": true,
    "priority": 1,
    "domains": [
      "cloudfam.io"
    ]
  },
  {
    "code": "upfiles",
    "name": "Upfiles",
    "enabled": true,
    "automaticDownloadEnabled": false,
    "priority": 100,
    "domains": [
      "upfiles.com",
      "upfilesgo.com"
    ]
  },
  {
    "code": "krakenfiles",
    "name": "Krakenfiles",
    "enabled": true,
    "automaticDownloadEnabled": false,
    "priority": 100,
    "domains": [
      "krakenfiles.com"
    ]
  },
  {
    "code": "torupload",
    "name": "Torupload",
    "enabled": true,
    "automaticDownloadEnabled": false,
    "priority": 100,
    "domains": [
      "d.torupload.com"
    ]
  },
  {
    "code": "thedatingguide",
    "name": "Thedatingguide",
    "enabled": true,
    "automaticDownloadEnabled": false,
    "priority": 100,
    "domains": [
      "thedatingguide.site"
    ]
  },
  {
    "code": "myupload",
    "name": "Myupload",
    "enabled": true,
    "automaticDownloadEnabled": false,
    "priority": 100,
    "domains": [
      "myupload.us"
    ]
  },
  {
    "code": "flash-files",
    "name": "Flash Files",
    "enabled": true,
    "automaticDownloadEnabled": false,
    "priority": 100,
    "domains": [
      "flash-files.com"
    ]
  }
];
async function registerDefaultHosts(config) {
    const db = await connect(config);
    try {
        await db.query('BEGIN');
        for (const h of hosts) {
            const result = await db.query('INSERT INTO hosts(code,name,enabled,automatic_download_enabled,priority) VALUES($1,$2,$3,$4,$5) ON CONFLICT(code) DO NOTHING RETURNING id', [h.code,h.name,h.enabled,h.automaticDownloadEnabled,h.priority]);
            if (!result.rowCount) continue;
            for (const domain of h.domains) await db.query('INSERT INTO host_domains(host_id,domain) VALUES($1,$2) ON CONFLICT(domain) DO NOTHING',[result.rows[0].id,domain]);
        }
        await db.query('COMMIT');
    } catch (error) { await db.query('ROLLBACK'); throw error; }
    finally { await db.end(); }
}
module.exports = { hosts, registerDefaultHosts };
