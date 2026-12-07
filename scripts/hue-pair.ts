// `npm run hue:pair`: connect Second Brain to your Philips Hue Bridge.
// Uses SECONDBRAIN_HUE_BRIDGE (or an address given after `--`), otherwise
// asks Philips' discovery service for bridges on your network. Then you press
// the round button on the bridge, and the address and a new key are saved in
// .env. With `-- --from-openhue` it reuses the OpenHue CLI's existing pairing
// (~/.openhue/config.yaml) instead. The key is never printed.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { bridgeBase, deviceTypeFor, discoverBridges, HueService, nodeRequester, pairBridge, readOpenHueConfig, setEnvValues } from '../src/server/hue.ts';

if (existsSync('.env')) process.loadEnvFile('.env');
const args = process.argv.slice(2);
let bridge = args.find((a) => !a.startsWith('--'))?.trim() || process.env.SECONDBRAIN_HUE_BRIDGE?.trim() || '';

/** Check the key with one read-only request, then save the address and key in .env. */
async function save(address: string, key: string) {
  const base = bridgeBase(address);
  if (!base) throw new Error(`Not a bridge address: ${address}`);
  const state = await new HueService({ base, key }, { request: nodeRequester }).state(true);
  const current = existsSync('.env') ? readFileSync('.env', 'utf8') : existsSync('.env.example') ? readFileSync('.env.example', 'utf8') : '';
  writeFileSync('.env', setEnvValues(current, { SECONDBRAIN_HUE_BRIDGE: address, SECONDBRAIN_HUE_KEY: key }));
  console.log(`\nConnected: ${state.lights.length} lights in ${state.rooms.length} rooms. The bridge address and the key are saved in .env (gitignored; the key is not shown).`);
  console.log('Restart Second Brain (npm start) and open Lights (G L).');
}

try {
  if (args.includes('--from-openhue')) {
    const file = join(homedir(), '.openhue', 'config.yaml');
    if (!existsSync(file)) throw new Error(`No OpenHue CLI config at ${file}. Run npm run hue:pair without --from-openhue to pair with the bridge button.`);
    const found = readOpenHueConfig(readFileSync(file, 'utf8'));
    if (!found) throw new Error(`${file} has no bridge and key. Run npm run hue:pair without --from-openhue.`);
    console.log(`Reusing the OpenHue CLI's pairing with the bridge at ${found.bridge}…`);
    await save(found.bridge, found.key);
    process.exit(0);
  }
  if (!bridge) {
    console.log('Looking for a Hue Bridge on your network (discovery.meethue.com)…');
    const found = await discoverBridges();
    if (found.length === 0) throw new Error('No Hue Bridge found. Give its address: npm run hue:pair -- 192.168.1.20');
    if (found.length > 1) console.log(`Found ${found.length} bridges (${found.join(', ')}); using the first. Give another with: npm run hue:pair -- <address>`);
    bridge = found[0];
  }
  const base = bridgeBase(bridge);
  if (!base) throw new Error(`Not a bridge address: ${bridge}`);

  console.log(`\nPress the round button on the Hue Bridge at ${new URL(base).host} now. Waiting up to a minute…`);
  const key = await pairBridge(nodeRequester, base, {
    deviceType: deviceTypeFor(),
    onWaiting: (left) => left % 5 === 0 && left > 0 && console.log(`  still waiting (${left * 2} s left)…`),
  });
  console.log('Paired.');
  await save(bridge, key);
} catch (err) {
  console.error(`\n${(err as Error).message}`);
  process.exit(1);
}
