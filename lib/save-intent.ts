/** What the split save button asked for: plain save, save and start a new one, or save then act on the detail page. */
export type SaveIntent = 'save' | 'new' | 'print' | 'whatsapp'

export function saveIntent(formData: FormData): SaveIntent {
  const v = formData.get('intent')
  if (v === 'new' || v === 'print' || v === 'whatsapp') return v
  // The older stand-alone "Save & new" button
  return formData.get('saveAndNew') === '1' ? 'new' : 'save'
}
