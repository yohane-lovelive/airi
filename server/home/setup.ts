// Writes the settings of the home server with new secrets. README.md tells how to use it.
import { generateKeyPairSync, randomBytes } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { argv, exit } from 'node:process'

const address = argv[2]
if (!address || !URL.canParse(address) || new URL(address).origin !== address) {
  console.error('Give the address of the server without a path, for example: node server/home/setup.ts https://mini-pc.example.ts.net:8444')
  exit(1)
}

const file = join(import.meta.dirname, '.env')

/** A secret that is safe in an address and in a settings file. */
function secret() {
  return randomBytes(32).toString('base64url')
}

// The API signs its requests to Auth with this key.
const { kty, crv, x, d } = generateKeyPairSync('ed25519').privateKey.export({ format: 'jwk' })
const publicKey = { kty, crv, x, kid: `home-${Date.now()}`, use: 'sig', alg: 'EdDSA' }

const settings = {
  // Docker Compose reads both files in this order. With the separator, the line works on each system.
  COMPOSE_PATH_SEPARATOR: ':',
  COMPOSE_FILE: '../docker-compose.yaml:docker-compose.yaml',
  PUBLIC_URL: address,
  DB_PASSWORD: secret(),
  STORAGE_SECRET: secret(),
  BETTER_AUTH_SECRET: secret(),
  LLM_ROUTER_MASTER_KEY: randomBytes(32).toString('base64'),
  INTERNAL_AUTH_PRIVATE_KEY: JSON.stringify({ ...publicKey, d }),
  INTERNAL_AUTH_PUBLIC_JWKS: JSON.stringify({ keys: [publicKey] }),
}

try {
  // `wx` fails when the file exists. The data of a server is lost without its first secrets.
  writeFileSync(file, `${Object.entries(settings).map(([name, value]) => `${name}='${value}'`).join('\n')}\n`, { flag: 'wx', mode: 0o600 })
}
catch (error) {
  if ((error as NodeJS.ErrnoException).code !== 'EEXIST')
    throw error
  console.error(`${file} exists already. It holds the only secrets of the server, so it stays as it is.`)
  exit(1)
}
console.info(`The settings are in ${file}. Keep a copy in a safe place: a backup is of no use without it.`)
