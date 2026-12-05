import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { TemplateStatus } from '@prisma/client';

@Injectable()
export class TemplatesService {
  constructor(private readonly prisma: PrismaService) {}

  async getTemplates(organizationId: string) {
    return this.prisma.messageTemplate.findMany({
      where: { organizationId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async createTemplate(
    organizationId: string,
    data: {
      name: string;
      category: string;
      language?: string;
      components: any;
    },
  ) {
    const slug = `${data.name.toLowerCase().replace(/[^a-z0-9_]/g, '_')}_${Date.now().toString(36)}`;
    return this.prisma.messageTemplate.create({
      data: {
        organizationId,
        name: slug,
        category: data.category || 'MARKETING',
        language: data.language || 'en_US',
        components: {
          displayName: data.name.trim(),
          ...(Array.isArray(data.components) ? { items: data.components } : data.components || {}),
        },
        status: TemplateStatus.APPROVED,
      },
    });
  }

  async deleteTemplate(organizationId: string, id: string) {
    await this.prisma.messageTemplate.deleteMany({
      where: { id, organizationId },
    });
    return { success: true };
  }
}

