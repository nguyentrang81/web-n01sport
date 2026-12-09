const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const env = require('../../src/config/env');

async function runSeed() {
  const connection = await mysql.createConnection({
    host: env.db.host,
    port: env.db.port,
    database: env.db.database,
    user: env.db.user,
    password: env.db.password,
    multipleStatements: true,
    charset: 'utf8mb4'
  });

  try {
    const sqlPath = path.join(__dirname, '002_full_roles_demo.sql');
    let sql = fs.readFileSync(sqlPath, 'utf8');
    // Strip DELIMITER directives so mysql2 multipleStatements can execute it directly
    sql = sql
      .replace(/^USE n01sport_dev;\s*$/m, '')
      .replace(/DELIMITER \$\$/g, '')
      .replace(/END\$\$/g, 'END;')
      .replace(/DELIMITER ;/g, '');

    const [results] = await connection.query(sql);
    const tableResult = Array.isArray(results)
      ? results.find((r) => Array.isArray(r) && r.length > 0 && r[0].role_code)
      : null;

    console.log('✅ Đã nạp thành công dữ liệu mẫu 6 vai trò và 3 cơ sở Đà Nẵng!');
    if (tableResult) {
      console.table(tableResult);
    }
  } finally {
    await connection.end();
  }
}

runSeed().catch((err) => {
  console.error('❌ Lỗi khi chạy seed:', err.message);
  process.exit(1);
});
