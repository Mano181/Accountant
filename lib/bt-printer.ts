/**
 * Web Bluetooth thermal printer connection.
 * Supports BLE UART (most Chinese 58/80mm printers) and SPP.
 */

// Common BLE UART service UUIDs for Chinese thermal printers
const BLE_UART_SERVICE = '49535343-fe7d-4ae5-8fa9-9fafd205e455'
const BLE_UART_WRITE_CHAR = '49535343-8841-43f4-a8d4-ecbe34729bb3'

// Fallback: generic printer service
const GENERIC_PRINTER_SERVICE = '000018f0-0000-1000-8000-00805f9b34fb'
const GENERIC_PRINTER_WRITE = '00002af1-0000-1000-8000-00805f9b34fb'

const CHUNK_SIZE = 100 // BLE MTU constraint on Android

export type PrinterState = 'idle' | 'connecting' | 'ready' | 'printing' | 'error'

export interface BluetoothPrinter {
  device: BluetoothDevice
  characteristic: BluetoothRemoteGATTCharacteristic
}

// navigator.bluetooth is not in TypeScript's lib.dom.d.ts yet; resolved by @types/web-bluetooth
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const bt = (): any => (navigator as any).bluetooth

export async function connectPrinter(): Promise<BluetoothPrinter> {
  if (!bt()) {
    throw new Error('Web Bluetooth is not supported in this browser. Use Chrome on Android.')
  }

  const device = await bt().requestDevice({
    filters: [{ services: [BLE_UART_SERVICE] }],
    optionalServices: [BLE_UART_SERVICE, GENERIC_PRINTER_SERVICE],
  }).catch(async () => {
    // Fallback: accept any device and try known services
    return bt().requestDevice({
      acceptAllDevices: true,
      optionalServices: [BLE_UART_SERVICE, GENERIC_PRINTER_SERVICE],
    })
  })

  const server = await device.gatt!.connect()

  // Try BLE UART first
  let characteristic: BluetoothRemoteGATTCharacteristic | null = null
  try {
    const service = await server.getPrimaryService(BLE_UART_SERVICE)
    characteristic = await service.getCharacteristic(BLE_UART_WRITE_CHAR)
  } catch {
    // Try generic printer service
    try {
      const service = await server.getPrimaryService(GENERIC_PRINTER_SERVICE)
      characteristic = await service.getCharacteristic(GENERIC_PRINTER_WRITE)
    } catch {
      throw new Error('Could not find a compatible print service on this device.')
    }
  }

  if (!characteristic) throw new Error('Could not find a compatible print service on this device.')
  return { device, characteristic }
}

export async function printData(
  characteristic: BluetoothRemoteGATTCharacteristic,
  data: Uint8Array,
): Promise<void> {
  for (let offset = 0; offset < data.length; offset += CHUNK_SIZE) {
    const chunk = data.slice(offset, offset + CHUNK_SIZE)
    await characteristic.writeValueWithoutResponse(chunk)
    // Small delay between chunks to avoid buffer overruns on cheap printers
    await new Promise((r) => setTimeout(r, 20))
  }
}
