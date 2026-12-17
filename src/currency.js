import { createContext, useContext } from 'react';

// Prices are stored in Divine (as poe.ninja gives them). The active currency only
// changes how they are shown and summed: `factor` converts Divine into it.
export const CURRENCIES = {
  divine: { code: 'divine', label: 'Divine', short: 'div' },
  chaos: { code: 'chaos', label: 'Chaos', short: 'c' },
};
export const CurrencyContext = createContext({ ...CURRENCIES.divine, factor: 1, rate: null });
export const useCurrency = () => useContext(CurrencyContext);
export const factorFor = (code, rate) => (code === 'chaos' && rate ? rate : 1);
export const roundTo2 = (value) => Math.round(value * 100) / 100;
