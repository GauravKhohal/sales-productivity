import { Controller, Get } from '@nestjs/common';
import { Db } from './db.js';
import { Public } from './common/security.js';

@Controller('health')
export class HealthController {
  constructor(private db: Db) {}

  @Public()
  @Get()
  async health() {
    await this.db.query('SELECT 1');
    return { status: 'ok', db: this.db.driver };
  }
}
