import { Controller, Get } from '@nestjs/common';
import { ApiOperation } from '@nestjs/swagger';
import { AppService } from './app.service.js';

@Controller()
export class AppController {
  constructor(private readonly appService: AppService) {}

  // returns the hello message, mostly to check the api is up
  @Get()
  @ApiOperation({
    summary: 'Check the API is up',
    description:
      'Returns a greeting. The deploy smoke test calls this to check the live API answers.',
  })
  getHello(): string {
    return this.appService.getHello();
  }
}
