import { buildTemplate } from '@/lib/item-import'

export function GET() {
  return new Response(new Uint8Array(buildTemplate()), {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': 'attachment; filename="items-import-template.xlsx"',
    },
  })
}
