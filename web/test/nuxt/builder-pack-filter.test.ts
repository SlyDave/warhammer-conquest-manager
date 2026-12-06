import { describe, expect, it } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { mountSuspended, registerEndpoint } from '@nuxt/test-utils/runtime'
import BuilderPage from '~/pages/builder/index.vue'
import { withApp } from './with-app'

const pack = (slug: string, name: string, releaseOrder: number, official: boolean) => ({
  slug,
  name,
  kind: 'war-pack' as const,
  releaseOrder,
  official,
  cycle: official
    ? { slug: 'warlord-cycle', name: 'Warlord Cycle', official: true, source: null }
    : { slug: 'navida-prime-cycle', name: 'Navida Prime Cycle', official: false, source: 'Apoka' },
  cardCount: 20,
  copyCount: 60,
  planetCount: 0,
})

const warlord = (slug: string, name: string, packSlug: string, packName: string) => ({
  slug,
  name,
  type: 'warlord',
  faction: 'space-marines',
  pack: { slug: packSlug, name: packName },
  banned: false,
})

registerEndpoint('/api/v1/packs', () => ({
  items: [
    pack('core-set', 'Core Set', 1, true),
    pack('the-scourge', 'The Scourge', 3, true),
    pack('aligned-stars', 'Aligned Stars', 24, false),
  ],
}))
registerEndpoint('/api/v1/formats', () => ({
  items: [
    {
      slug: 'ffg',
      name: 'FFG',
      description: '',
      pledgeCount: 0,
      rules: { allowedPacks: ['core-set', 'the-scourge'] },
    },
    {
      slug: 'apoka',
      name: 'Apoka',
      description: '',
      pledgeCount: 28,
      rules: { allowedPacks: null },
    },
    {
      slug: 'anything-goes',
      name: 'Anything Goes',
      description: '',
      pledgeCount: 28,
      rules: { allowedPacks: null },
    },
  ],
}))
registerEndpoint('/api/v1/cards', () => ({
  items: [
    warlord('captain-cato-sicarius', 'Captain Cato Sicarius', 'core-set', 'Core Set'),
    warlord('ragnar', 'Ragnar', 'the-scourge', 'The Scourge'),
    warlord('apoka-lord', 'Apoka Lord', 'aligned-stars', 'Aligned Stars'),
  ],
  total: 3,
  page: 1,
  pageSize: 100,
}))

type Item = { type?: string; label: string; value?: string }

async function mountPage() {
  const wrapper = await mountSuspended(withApp(BuilderPage))
  await flushPromises()
  await new Promise((r) => setTimeout(r, 0))
  await flushPromises()
  const page = wrapper.findComponent(BuilderPage)
  const vm = page.vm as unknown as {
    format: string
    selectedPacks: string[]
    packItems: Item[][]
  }
  const packOptions = () =>
    vm.packItems
      .flat()
      .filter((i) => i.type !== 'label')
      .map((i) => i.value)
  const groupLabels = () =>
    vm.packItems
      .flat()
      .filter((i) => i.type === 'label')
      .map((i) => i.label)
  const warlords = () => wrapper.findAll('button[data-slug]').map((b) => b.attributes('data-slug'))
  return { wrapper, vm, packOptions, groupLabels, warlords }
}

describe('builder warlord picker: Pack filter', () => {
  it('lists every pack, grouped, in the Apoka format', async () => {
    const { wrapper, packOptions, groupLabels } = await mountPage()
    expect(wrapper.find('[data-testid="picker-pack"]').exists()).toBe(true)
    expect(packOptions()).toEqual(['core-set', 'the-scourge', 'aligned-stars'])
    expect(groupLabels()).toEqual(['Official – Fantasy Flight Games', 'Unofficial – Apoka'])
  })

  it('lists only official packs in the FFG format, and drops Apoka packs already chosen', async () => {
    const { vm, packOptions, groupLabels, warlords } = await mountPage()
    vm.selectedPacks = ['core-set', 'aligned-stars']
    await flushPromises()
    expect(warlords().sort()).toEqual(['apoka-lord', 'captain-cato-sicarius'])
    vm.format = 'ffg'
    await flushPromises()
    expect(packOptions()).toEqual(['core-set', 'the-scourge'])
    expect(groupLabels()).toEqual(['Official – Fantasy Flight Games'])
    expect(vm.selectedPacks).toEqual(['core-set'])
    expect(warlords()).toEqual(['captain-cato-sicarius'])
  })

  it('shows warlords from any of the chosen packs', async () => {
    const { vm, warlords } = await mountPage()
    vm.format = 'anything-goes'
    vm.selectedPacks = ['the-scourge', 'aligned-stars']
    await flushPromises()
    expect(warlords().sort()).toEqual(['apoka-lord', 'ragnar'])
  })
})
