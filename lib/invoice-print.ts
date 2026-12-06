import { prisma } from './db'
import { PRINT_ACCENTS, PRINT_PAPERS, PRINT_THEMES } from './schemas/invoice-print'

export type PrintTheme = (typeof PRINT_THEMES)[number]
export type PrintPaper = (typeof PRINT_PAPERS)[number]

/** How a business wants its printed documents to look (Settings -> Invoice print). */
export interface PrintSettings {
  theme: PrintTheme
  paper: PrintPaper
  accent: string
  showHsn: boolean
  showDiscount: boolean
  showUnit: boolean
  showSignature: boolean
  showBank: boolean
  /** Data URIs, from the uploaded images (or the legacy logo URL). */
  logoSrc: string | null
  signatureSrc: string | null
}

/** Documents the PDF can print. */
export type PrintDocKind = 'INVOICE' | 'ESTIMATE' | 'PROFORMA' | 'CHALLAN'

/** The one place a document's printed title comes from. */
export function documentTitle(kind: PrintDocKind, isGst: boolean): string {
  if (kind === 'ESTIMATE') return 'ESTIMATE'
  if (kind === 'PROFORMA') return 'PROFORMA INVOICE'
  if (kind === 'CHALLAN') return 'DELIVERY CHALLAN'
  return isGst ? 'TAX INVOICE' : 'BILL OF SUPPLY'
}

/** Title-case noun used in "Invoice #", "computer-generated …". */
export function documentNoun(kind: PrintDocKind, isGst: boolean): string {
  if (kind === 'ESTIMATE') return 'estimate'
  if (kind === 'PROFORMA') return 'proforma invoice'
  if (kind === 'CHALLAN') return 'challan'
  return isGst ? 'invoice' : 'bill'
}

const pick = <T extends string>(allowed: readonly T[], v: string | null | undefined, fallback: T): T =>
  allowed.includes(v as T) ? (v as T) : fallback

/** A logo URL is only embedded when it is a PNG/JPEG data URI or an https URL. */
function safeLegacyLogo(src: string | null | undefined): string | null {
  if (!src) return null
  return /^data:image\/(png|jpe?g);base64,/.test(src) || /^https:\/\//.test(src) ? src : null
}

export type PrintOverrides = { theme?: string | null; paper?: string | null; accent?: string | null }

/** The business's print settings and images, optionally overridden (the settings page's preview). */
export async function loadPrintSettings(businessId: string, overrides: PrintOverrides = {}) {
  const [biz, assets] = await Promise.all([
    prisma.business.findUnique({
      where: { id: businessId },
      select: {
        bankName: true, bankAccountNo: true, bankIfsc: true, upiId: true, termsAndConditions: true, logoUrl: true,
        invoiceTheme: true, invoicePaper: true, invoiceAccent: true,
        printShowHsn: true, printShowDiscount: true, printShowUnit: true, printShowSignature: true, printShowBank: true,
      },
    }),
    prisma.businessAsset.findMany({ where: { businessId } }),
  ])
  const dataUri = (kind: string) => {
    const a = assets.find((x) => x.kind === kind)
    return a ? `data:${a.mime};base64,${Buffer.from(a.data).toString('base64')}` : null
  }
  const accents = PRINT_ACCENTS.map((a) => a.value)
  const settings: PrintSettings = {
    theme: pick(PRINT_THEMES, overrides.theme ?? biz?.invoiceTheme, 'CLASSIC'),
    paper: pick(PRINT_PAPERS, overrides.paper ?? biz?.invoicePaper, 'A4'),
    accent: pick(accents, overrides.accent ?? biz?.invoiceAccent, accents[0]),
    showHsn: biz?.printShowHsn ?? true,
    showDiscount: biz?.printShowDiscount ?? true,
    showUnit: biz?.printShowUnit ?? true,
    showSignature: biz?.printShowSignature ?? true,
    showBank: biz?.printShowBank ?? true,
    logoSrc: dataUri('LOGO') ?? safeLegacyLogo(biz?.logoUrl),
    signatureSrc: dataUri('SIGNATURE'),
  }
  return { settings, biz }
}
