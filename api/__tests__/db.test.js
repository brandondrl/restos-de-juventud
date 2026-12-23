// Reutilización de la conexión: rápida entre peticiones seguidas, nueva si la instancia estuvo congelada.
jest.mock('postgres', () => jest.fn(() => ({ end: jest.fn().mockResolvedValue(undefined) })));

const postgres = require('postgres');

const ORIGINAL_ENV = process.env;
let getSql;

beforeEach(() => {
  process.env = { ...ORIGINAL_ENV, DATABASE_URL: 'postgres://prueba' };
  jest.useFakeTimers();
  postgres.mockClear();
  jest.isolateModules(() => { ({ getSql } = require('../_db')); });
});
afterEach(() => { process.env = ORIGINAL_ENV; jest.useRealTimers(); });

it('peticiones seguidas comparten conexión', () => {
  const first = getSql();
  jest.advanceTimersByTime(29000);
  expect(getSql()).toBe(first);
  jest.advanceTimersByTime(29000);
  expect(getSql()).toBe(first);
});

it('tras más de 30 s sin uso cierra la vieja y abre otra', () => {
  const first = getSql();
  jest.advanceTimersByTime(31000);
  expect(getSql()).not.toBe(first);
  expect(first.end).toHaveBeenCalledTimes(1);
});
