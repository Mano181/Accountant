import { buildPartyTemplate } from '@/lib/party-import'

export function GET() {
  return new Response(new Uint8Array(buildPartyTemplate()), {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': 'attachment; filename="parties-import-template.xlsx"',
    },
  })
}
