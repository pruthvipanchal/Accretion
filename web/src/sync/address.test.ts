import { expect, it } from 'vitest'
import { readAddress } from './address'

it.each([
  ['habits.example.com', 'https://habits.example.com'],
  [' https://habits.example.com/ ', 'https://habits.example.com'],
  ['https://example.com/habits/', 'https://example.com/habits'],
  ['https://habits.example.com/api', 'https://habits.example.com'],
  ['habits.example.com:8443', 'https://habits.example.com:8443'],
  ['HTTPS://Habits.Example.com', 'https://habits.example.com'],
  // A password would travel in the clear.
  ['http://habits.example.com', null],
  ['', null],
  ['habits', null],
  ['my server.com', null],
])('reads %j as %j', (typed, address) => expect(readAddress(typed)).toBe(address))
