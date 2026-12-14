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
    // demoPassword: whether the sign-in page may show the published demo password (not when SEED_PASSWORD overrides it).
    return { status: 'ok', db: this.db.driver, demoPassword: !process.env.SEED_PASSWORD };
  }
}
