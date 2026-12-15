'use strict'
const { Pool } = require('pg')

class Database {
  constructor(connectionString) {
    this.pool = new Pool({ connectionString, max: 20 })
  }

  async query(text, params) {
    const { rows } = await this.pool.query(text, params)
    return rows
  }

  async execute(text, params) {
    await this.pool.query(text, params)
  }

  async close() {
    await this.pool.end()
  }
}

module.exports = { Database }
