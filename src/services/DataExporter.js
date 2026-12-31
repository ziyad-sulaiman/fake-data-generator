import initSqlJs from 'sql.js';
import sqlWasmUrl from 'sql.js/dist/sql-wasm.wasm?url';

/**
 * Handles formatting and downloading generated data as CSV, JSON, or SQLite (.db).
 */
export class DataExporter {
  static sqlPromise = null;

  static async getSqlEngine() {
    if (!this.sqlPromise) {
      this.sqlPromise = initSqlJs({
        locateFile: () => sqlWasmUrl
      });
    }

    try {
      return await this.sqlPromise;
    } catch (err) {
      this.sqlPromise = null;
      throw err;
    }
  }

  static convertToCsv(data) {
    if (!Array.isArray(data) || data.length === 0) return '';

    const headers = Object.keys(data[0]);
    const csvRows = [headers.map((h) => this.escapeCsvValue(h)).join(',')];

    data.forEach((row) => {
      const values = headers.map((header) => this.escapeCsvValue(row[header]));
      csvRows.push(values.join(','));
    });

    return csvRows.join('\n');
  }

  static escapeCsvValue(value) {
    const str = String(value ?? '');
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  }

  static convertToJson(data) {
    if (!Array.isArray(data)) return '[]';
    return JSON.stringify(data, null, 2);
  }

  static sanitizeIdentifier(name, fallback = 'column') {
    const cleaned = String(name ?? '')
      .trim()
      .replace(/[^a-zA-Z0-9_]/g, '_')
      .replace(/^(\d)/, '_$1');
    return cleaned || fallback;
  }

  static async buildSqliteBuffer(data, tableName = 'records') {
    if (!Array.isArray(data) || data.length === 0) {
      return new Uint8Array();
    }

    const SQL = await this.getSqlEngine();
    const db = new SQL.Database();

    try {
      const safeTable = this.sanitizeIdentifier(tableName, 'records');
      const rawHeaders = Object.keys(data[0]);
      const safeHeaders = rawHeaders.map((h, idx) => this.sanitizeIdentifier(h, `col_${idx + 1}`));

      const colDefinitions = safeHeaders.map((col) => `"${col}" TEXT`).join(', ');
      db.run(`CREATE TABLE "${safeTable}" (${colDefinitions});`);

      const placeholders = safeHeaders.map(() => '?').join(', ');
      const insertSql = `INSERT INTO "${safeTable}" (${safeHeaders.map((c) => `"${c}"`).join(', ')}) VALUES (${placeholders});`;
      const stmt = db.prepare(insertSql);

      db.run('BEGIN TRANSACTION;');
      data.forEach((row) => {
        const params = rawHeaders.map((header) => {
          const val = row[header];
          return val === undefined || val === null ? null : String(val);
        });
        stmt.run(params);
      });
      db.run('COMMIT;');
      stmt.free();

      return db.export();
    } finally {
      db.close();
    }
  }

  static triggerBlobDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');

    link.href = url;
    link.download = filename;
    link.style.visibility = 'hidden';

    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  static async exportData(format, data, baseFilename = `dataset_${Date.now()}`) {
    if (!Array.isArray(data) || data.length === 0) {
      throw new Error('No generated array data available to export.');
    }

    const normalized = String(format ?? 'csv').trim().toLowerCase();

    switch (normalized) {
      case 'csv': {
        const csvText = this.convertToCsv(data);
        const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
        this.triggerBlobDownload(blob, `${baseFilename}.csv`);
        return;
      }
      case 'json': {
        const jsonText = this.convertToJson(data);
        const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8;' });
        this.triggerBlobDownload(blob, `${baseFilename}.json`);
        return;
      }
      case 'db':
      case 'sqlite': {
        const sqliteBytes = await this.buildSqliteBuffer(data, 'records');
        const blob = new Blob([sqliteBytes], { type: 'application/x-sqlite3' });
        this.triggerBlobDownload(blob, `${baseFilename}.db`);
        return;
      }
      default:
        throw new Error(`Unsupported export format: "${format}"`);
    }
  }
}
