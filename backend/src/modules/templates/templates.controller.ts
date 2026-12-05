import { Controller, Get, Post, Delete, Param, Body, UseGuards, Request } from '@nestjs/common';
import { TemplatesService } from './templates.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';

@Controller('templates')
@UseGuards(JwtAuthGuard)
export class TemplatesController {
  constructor(private readonly templatesService: TemplatesService) {}

  @Get()
  async getTemplates(@Request() req: any) {
    return this.templatesService.getTemplates(req.user.organizationId);
  }

  @Post()
  async createTemplate(
    @Request() req: any,
    @Body() body: { name: string; category: string; language?: string; components: any },
  ) {
    return this.templatesService.createTemplate(req.user.organizationId, body);
  }

  @Delete(':id')
  async deleteTemplate(@Request() req: any, @Param('id') id: string) {
    return this.templatesService.deleteTemplate(req.user.organizationId, id);
  }
}

