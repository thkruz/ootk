import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, delimiter } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';

const dir = fileURLToPath(new URL('.', import.meta.url));
const jars = JSON.parse(readFileSync(join(dir, 'sha256.json'), 'utf8'));
const cache = process.env.OREKIT_CACHE || join(tmpdir(), 'ootk-reference-14.0');
mkdirSync(cache, { recursive: true });
const classpath = [];
for (const [name, hash] of Object.entries(jars)) {
  const jar = join(cache, name + '.jar');
  const path = name === 'orekit' ? 'orekit/orekit/14.0/orekit-14.0' : 'hipparchus/' + name + '/5.0/' + name + '-5.0';
  if (!existsSync(jar)) {
    const response = await globalThis.fetch('https://repo.maven.apache.org/maven2/org/' + path + '.jar');
    if (!response.ok) throw Error('Maven Central returned ' + response.status);
    writeFileSync(jar, new Uint8Array(await response.arrayBuffer()));
  }
  if (createHash('sha256').update(readFileSync(jar)).digest('hex') !== hash) throw Error('Checksum mismatch: ' + name);
  classpath.push(jar);
}

const cases = JSON.parse(readFileSync(join(dir, '../../src/sgp4/__tests__/sgp4-python-reference.json'), 'utf8'));
const pairs = [0, 2, 3, 6, 10, 16, 17, 20, 21, 24].map(i => [cases[i].l1, cases[i].l2]);
pairs.push(['1 00005U 24001A   24100.50000000  .00000000  00000+0  00000+0 0  9992',
  '2 00005   0.0000   0.0000 0000000   0.0000   0.0000 01.00000000    08']);
pairs.push([pairs[10][0], '2 00005   0.0000   0.0000 3674036   0.0007   0.0009 01.00000000    03']);
const result = spawnSync('java', ['-cp', classpath.join(delimiter), join(dir, 'Generate.java')], {
  input: pairs.flat().join('\n') + '\n', encoding: 'utf8',
});
if (result.status !== 0) throw result.error || Error(result.stderr);
const rows = { pairs, tle: [], kepler: [], station: [], time: [], elements: [], encounter: [], interpolation: [], inversion: [], maneuver: [], signal: [], radar: [], atmosphere: [], clocks: [], teme: [], fixed: [], site: [], ric: [] };
for (const line of result.stdout.trim().split(/\r?\n/)) {
  const [kind, ...fields] = line.split('\t');
  rows[kind].push(fields.map(value => JSON.parse(value)));
}
const json = '{\n' + Object.entries(rows).map(([key, values]) =>
  '  "' + key + '": [\n    ' + values.map(row => JSON.stringify(row)).join(',\n    ') + '\n  ]').join(',\n') + '\n}\n';
writeFileSync(join(dir, 'vectors.json'), json);


// Use a shared station orientation to isolate estimation from Earth orientation.
// No target states, measurements or fitted values are passed to the reference.
if (process.argv.includes('--estimation')) {
  const { EpochUTC, ITRF, Vector3D } = await import('../../dist/main.js');
  const epoch = EpochUTC.fromDateTimeString('2024-04-09T12:00:00Z');
  const basis = Array.from({ length: 21 }, (_, i) => {
    const axes = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];

    return axes.flatMap((axis) => {
      const site = new ITRF(epoch.roll(1436 * i), new Vector3D(...axis), new Vector3D(0, 0, 0));

      return Array.from(site.toJ2000().position.toArray());
    }).join(' ');
  });
  const generated = spawnSync('java', ['-cp', classpath.join(delimiter), join(dir, 'GenerateEstimation.java')], {
    input: basis.join('\n'), encoding: 'utf8',
  });

  if (generated.status !== 0) {
    throw generated.error || Error(generated.stderr);
  }
  const data = { cov: [], fits: [] };

  for (const line of generated.stdout.trim().split(/\r?\n/u)) {
    const [tag, ...items] = line.split('\t');

    if (tag === 'fit') {
      const kind = items.shift();
      const [y, w, b, r, C, F] = items.map((value) => JSON.parse(value));

      data.fits.push({ kind, y, w, b, r, C, F });
    } else if (tag === 'cov') {
      const [t, x, p, y] = items.map((value) => JSON.parse(value));

      data.cov.push({ t, x, p, y });
    } else if (tag === 'seed') {
      [data.seed, data.dt] = items.map((value) => JSON.parse(value));
    } else if (tag === 'combined') {
      data.combined = JSON.parse(items[0]);
    } else if (tag === 'filtered') {
      data.filtered = JSON.parse(items[0]);
    }
  }
  writeFileSync(join(dir, 'estimation.json'), JSON.stringify(data, null, 2) + '\n');
}
