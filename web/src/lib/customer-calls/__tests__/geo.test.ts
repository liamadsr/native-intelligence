import { expect, it, vi } from 'vitest'
import { locateAddress } from '../geo'

/** The line the geocoder is asked for. */
async function asked(address: string): Promise<string | null> {
  const fetch = vi.fn(async (_url: string) => new Response('{}'))
  await locateAddress(address, { fetch: fetch as never })
  return fetch.mock.calls.length ? new URL(fetch.mock.calls[0][0]).searchParams.get('address') : null
}

it.each([
  ['1200 Flatbush Avenue, Brooklyn 11226', '1200 Flatbush Avenue, Brooklyn 11226'],
  ['100 Example Street, Miami, FL 33139', '100 Example Street, Miami, FL 33139'],
  ['100 Unity Street, Boston', '100 Unity Street, Boston'],
  ['210 West 78th Street, Apt 4B, New York 10024', '210 West 78th Street, New York 10024'],
  ['210 West 78th Street, apartment B, New York', '210 West 78th Street, New York'],
  ['210 West 78th Street #4, New York', '210 West 78th Street, New York'],
  ['210 West 78th Street, 3rd floor, New York', '210 West 78th Street, New York'],
  ['210 West 78th Street, Fl 3, New York', '210 West 78th Street, New York'],
])('asks for the street of %s', async (address, line) => {
  expect(await asked(address)).toBe(line)
})
