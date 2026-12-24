/* Contracts: an optional handicap for the next sector, paid when it is cleared.
 * A pilot who is ahead can trade safety for faster upgrades. */
export const CONTRACTS = Object.freeze([
  { id: 'storm', name: 'Storm front', icon: 'ϟ', pay: .9, text: 'Strikes hit the field twice as often, in any sector.' },
  { id: 'veterans', name: 'Veteran crews', icon: '★', pay: .8, text: 'Enemy ships and guardians have 35% more hull.' },
  { id: 'barrage', name: 'Live fire', icon: '⁂', pay: .9, text: 'Hostile rounds fly 25% faster.' },
  { id: 'glass', name: 'Stripped armour', icon: '◇', pay: 1, text: 'You launch with half your hull.' },
  { id: 'silent', name: 'Sealed magazine', icon: '✺', pay: .6, text: 'Nova charges stay locked.' },
  { id: 'drained', name: 'Dry capacitor', icon: '⌁', pay: 1.2, text: 'Your shield does not recharge.' },
]);
const byId = new Map(CONTRACTS.map(contract => [contract.id, contract]));
export const contractInfo = id => byId.get(id);

/** Three offers for the coming sector, fixed by the campaign's salt. */
export function offerContracts(s) {
  const pool = CONTRACTS.map(contract => contract.id), offers = [];
  let seed = (Math.imul(s.salt + 7, 0x85ebca6b) ^ Math.imul(s.level + 3, 0x9e3779b1)) >>> 0;
  while (offers.length < 3) {
    seed = (Math.imul(seed ^ seed >>> 15, 0x2c1b3c6d) + 0x9e3779b9) >>> 0;
    offers.push(pool.splice(seed % pool.length, 1)[0]);
  }
  return offers;
}

/** Sign an offered contract; choosing the signed one again tears it up. */
export function signContract(s, id) {
  if (s.status !== 'hangar' || !s.offers?.includes(id)) return false;
  s.contract = s.contract === id ? null : id;
  return true;
}
