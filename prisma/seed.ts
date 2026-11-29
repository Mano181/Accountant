import 'dotenv/config'
import bcrypt from 'bcryptjs'
import { prisma } from '../lib/db'
import { rebuildLedger } from '../lib/ledger'

async function main() {
  // Upsert demo user
  const passwordHash = await bcrypt.hash('password123', 12)
  const user = await prisma.user.upsert({
    where: { email: 'owner@example.com' },
    update: { name: 'Priya Raman', passwordHash },
    create: {
      email: 'owner@example.com',
      name: 'Priya Raman',
      passwordHash,
    },
  })

  // Delete existing demo businesses (idempotent)
  await prisma.business.deleteMany({
    where: {
      memberships: { some: { userId: user.id } },
      name: { in: ['Raman Traders', 'Coastal Hardware'] },
    },
  })

  // ——— Raman Traders ———
  const raman = await prisma.business.create({
    data: {
      name: 'Raman Traders',
      gstin: '33AAAAA0000A1Z5',
      stateCode: '33',
      address: '14 Anna Salai, Chennai 600002',
      phone: '+91 98400 12345',
      email: 'billing@ramantraders.example',
      invoicePrefix: 'INV-',
      nonGstPrefix: 'BILL-',
      memberships: {
        create: { userId: user.id, role: 'OWNER' },
      },
    },
  })

  // Parties for Raman Traders
  await prisma.party.createMany({
    data: [
      {
        businessId: raman.id,
        name: 'Kumar Stores',
        type: 'CUSTOMER',
        gstin: '33BBBBB1111B1Z4',
        stateCode: '33',
        openingBalance: '0',
      },
      {
        businessId: raman.id,
        name: 'Mumbai Electricals',
        type: 'CUSTOMER',
        gstin: '27CCCCC2222C1Z3',
        stateCode: '27',
        openingBalance: '1500.00',
      },
      {
        businessId: raman.id,
        name: 'Walk-in customer',
        type: 'CUSTOMER',
      },
      {
        businessId: raman.id,
        name: 'Sundaram Wholesale',
        type: 'SUPPLIER',
        gstin: '33DDDDD3333D1Z2',
        stateCode: '33',
      },
    ],
  })

  // Items for Raman Traders
  const itemsData = [
    {
      businessId: raman.id,
      name: 'Ceiling fan 1200mm',
      hsnCode: '8414',
      unit: 'PCS',
      salePrice: '2450.00',
      purchasePrice: '1980.00',
      gstRatePct: '18',
      stockQty: '24',
      lowStockAt: '5',
    },
    {
      businessId: raman.id,
      name: 'LED bulb 9W',
      hsnCode: '8539',
      unit: 'PCS',
      salePrice: '99.50',
      purchasePrice: '62.00',
      gstRatePct: '12',
      stockQty: '3',
      lowStockAt: '10',
    },
    {
      businessId: raman.id,
      name: 'Copper wire 1.5sqmm',
      hsnCode: '8544',
      unit: 'MTR',
      salePrice: '32.00',
      purchasePrice: '24.50',
      gstRatePct: '18',
      stockQty: '500',
      lowStockAt: '100',
    },
    {
      businessId: raman.id,
      name: 'Electrician visit',
      hsnCode: '9987',
      unit: 'HRS',
      salePrice: '450.00',
      gstRatePct: '18',
      stockQty: '0',
    },
  ]

  for (const itemData of itemsData) {
    const item = await prisma.item.create({ data: itemData })
    if (Number(itemData.stockQty) > 0) {
      await prisma.stockLedger.create({
        data: {
          businessId: raman.id,
          itemId: item.id,
          date: new Date(),
          qtyDelta: itemData.stockQty,
          reason: 'OPENING',
          refType: 'OPENING',
          refId: item.id,
        },
      })
    }
  }

  // ——— Coastal Hardware ———
  const coastal = await prisma.business.create({
    data: {
      name: 'Coastal Hardware',
      gstin: '29BBBBB1111B1Z4',
      stateCode: '29',
      address: '5 MG Road, Bengaluru 560001',
      invoicePrefix: 'CH-',
      nonGstPrefix: 'CHB-',
      memberships: {
        create: { userId: user.id, role: 'OWNER' },
      },
    },
  })

  await prisma.party.create({
    data: {
      businessId: coastal.id,
      name: 'Bengaluru Builders',
      type: 'CUSTOMER',
      stateCode: '29',
    },
  })

  // Books: post the openings and anything else the seed wrote straight to the database
  await rebuildLedger(raman.id)
  await rebuildLedger(coastal.id)

  console.log('Seed complete.')
  console.log(`  Demo login: owner@example.com / password123`)
  console.log(`  Raman Traders (id: ${raman.id})`)
  console.log(`  Coastal Hardware (id: ${coastal.id})`)
}

main()
  .catch((e) => {
    console.error(e)
    process.exit(1)
  })
  .finally(() => prisma.$disconnect())
