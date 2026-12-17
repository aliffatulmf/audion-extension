import { spawnSync } from "node:child_process";
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  sign,
  verify as verifySignature,
} from "node:crypto";
import { chmod, mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateRawSync, inflateRawSync } from "node:zlib";

const root = resolve(import.meta.dirname, "..");
const defaultExtension = resolve(root, "extension");
export const defaultOutDir = resolve(root, "build");
export const defaultKeyPath = resolve(defaultOutDir, "audion.pem");

const CRX_MAGIC = "Cr24";
const CRX_VERSION = 3;
const SIGNATURE_CONTEXT = Buffer.from("CRX3 SignedData\0", "latin1");
const SKIPPED_FILES = new Set([".DS_Store", "Thumbs.db", "desktop.ini"]);

let crcTable;

export function crc32(buffer) {
  crcTable ??= Array.from({ length: 256 }, (_, index) => {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xed_b8_83_20 ^ (value >>> 1) : value >>> 1;
    }
    return value >>> 0;
  });
  let crc = 0xff_ff_ff_ff;
  for (const byte of buffer) {
    crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xff_ff_ff_ff) >>> 0;
}

function dosDateTime(date) {
  const year = Math.max(1980, date.getUTCFullYear());
  return {
    time: (date.getUTCHours() << 11) | (date.getUTCMinutes() << 5) | (date.getUTCSeconds() >> 1),
    date: ((year - 1980) << 9) | ((date.getUTCMonth() + 1) << 5) | date.getUTCDate(),
  };
}

function zip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const { name, data, time, date } of entries) {
    const nameBytes = Buffer.from(name, "utf-8");
    const compressed = deflateRawSync(data, { level: 9 });
    const stored = compressed.length >= data.length;
    const body = stored ? data : compressed;
    const checksum = crc32(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04_03_4b_50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x08_00, 6);
    local.writeUInt16LE(stored ? 0 : 8, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, nameBytes, body);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02_01_4b_50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x08_00, 8);
    central.writeUInt16LE(stored ? 0 : 8, 10);
    central.writeUInt16LE(time, 12);
    central.writeUInt16LE(date, 14);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE((0o10_0644 << 16) >>> 0, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBytes);

    offset += local.length + nameBytes.length + body.length;
  }

  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06_05_4b_50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

function varint(value) {
  const bytes = [];
  let remaining = value;
  do {
    let byte = remaining % 128;
    remaining = Math.floor(remaining / 128);
    if (remaining > 0) {
      byte |= 0x80;
    }
    bytes.push(byte);
  } while (remaining > 0);
  return Buffer.from(bytes);
}

function bytesField(field, payload) {
  return Buffer.concat([varint(field * 8 + 2), varint(payload.length), payload]);
}

function readVarint(buffer, offset) {
  let value = 0;
  let scale = 1;
  for (;;) {
    const byte = buffer[offset];
    offset += 1;
    value += (byte & 0x7f) * scale;
    if ((byte & 0x80) === 0) {
      return [value, offset];
    }
    scale *= 128;
  }
}

function readFields(buffer) {
  const fields = [];
  let offset = 0;
  while (offset < buffer.length) {
    let key;
    [key, offset] = readVarint(buffer, offset);
    const field = Math.floor(key / 8);
    const wire = key % 8;
    if (wire === 2) {
      let length;
      [length, offset] = readVarint(buffer, offset);
      fields.push({ field, value: buffer.subarray(offset, offset + length) });
      offset += length;
    } else if (wire === 0) {
      let value;
      [value, offset] = readVarint(buffer, offset);
      fields.push({ field, value });
    } else {
      throw new Error(`Unsupported protobuf wire type ${wire}`);
    }
  }
  return fields;
}

export function crxIdBytes(publicKeyDer) {
  return createHash("sha256").update(publicKeyDer).digest().subarray(0, 16);
}

export function extensionId(publicKeyDer) {
  return [...crxIdBytes(publicKeyDer)]
    .map((byte) => String.fromCharCode(97 + (byte >> 4), 97 + (byte & 0x0f)))
    .join("");
}

export function parseCrx(buffer) {
  if (buffer.length < 12 || buffer.subarray(0, 4).toString("latin1") !== CRX_MAGIC) {
    throw new Error("Not a CRX archive");
  }
  const version = buffer.readUInt32LE(4);
  if (version !== CRX_VERSION) {
    throw new Error(`Unsupported CRX version ${version}`);
  }
  const headerLength = buffer.readUInt32LE(8);
  const header = buffer.subarray(12, 12 + headerLength);
  const payload = buffer.subarray(12 + headerLength);
  const fields = readFields(header);

  const proof = fields.find((entry) => entry.field === 2)?.value;
  const signedHeaderData = fields.find((entry) => entry.field === 10_000)?.value;
  if (!proof || !signedHeaderData) {
    throw new Error("CRX header is missing its signature");
  }

  const proofFields = readFields(proof);
  return {
    version,
    headerLength,
    payload,
    publicKey: proofFields.find((entry) => entry.field === 1)?.value,
    signature: proofFields.find((entry) => entry.field === 2)?.value,
    signedHeaderData,
    crxId: readFields(signedHeaderData).find((entry) => entry.field === 1)?.value,
  };
}

export function signatureMessage(signedHeaderData, payload) {
  const length = Buffer.alloc(4);
  length.writeUInt32LE(signedHeaderData.length);
  return Buffer.concat([SIGNATURE_CONTEXT, length, signedHeaderData, payload]);
}

export function readZipEntries(payload) {
  if (payload.length < 22) {
    throw new Error("CRX payload is not a zip archive");
  }
  let end = payload.length - 22;
  while (end >= 0 && payload.readUInt32LE(end) !== 0x06_05_4b_50) {
    end -= 1;
  }
  if (end < 0) {
    throw new Error("CRX payload is not a zip archive");
  }

  const count = payload.readUInt16LE(end + 10);
  let offset = payload.readUInt32LE(end + 16);
  const entries = [];
  for (let index = 0; index < count; index += 1) {
    if (payload.readUInt32LE(offset) !== 0x02_01_4b_50) {
      throw new Error("Malformed zip central directory");
    }
    const method = payload.readUInt16LE(offset + 10);
    const compressedSize = payload.readUInt32LE(offset + 20);
    const nameLength = payload.readUInt16LE(offset + 28);
    const extraLength = payload.readUInt16LE(offset + 30);
    const commentLength = payload.readUInt16LE(offset + 32);
    const localOffset = payload.readUInt32LE(offset + 42);
    const name = payload.subarray(offset + 46, offset + 46 + nameLength).toString("utf-8");
    const start =
      localOffset + 30 + payload.readUInt16LE(localOffset + 26) + payload.readUInt16LE(localOffset + 28);
    const body = payload.subarray(start, start + compressedSize);
    entries.push({
      name,
      data: method === 0 ? Buffer.from(body) : inflateRawSync(body),
    });
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

export function verifyCrx(buffer, publicKeyDer = parseCrx(buffer).publicKey) {
  const { payload, signature, signedHeaderData } = parseCrx(buffer);
  const publicKey = createPublicKey({
    key: publicKeyDer,
    format: "der",
    type: "spki",
  });
  if (!verifySignature("sha256", signatureMessage(signedHeaderData, payload), publicKey, signature)) {
    throw new Error("CRX signature does not verify");
  }
  return extensionId(publicKeyDer);
}

async function collectFiles(directory) {
  const files = [];
  for (const entry of await readdir(directory, {
    recursive: true,
    withFileTypes: true,
  })) {
    if (!entry.isFile()) {
      continue;
    }
    const path = join(entry.parentPath, entry.name);
    const name = relative(directory, path).split(sep).join("/");
    if (SKIPPED_FILES.has(entry.name) || name.endsWith(".pem")) {
      continue;
    }
    files.push({
      name,
      data: await readFile(path),
      mtime: (await stat(path)).mtime,
    });
  }
  return files.sort((left, right) => {
    if (left.name === "manifest.json") {
      return -1;
    }
    if (right.name === "manifest.json") {
      return 1;
    }
    return left.name.localeCompare(right.name);
  });
}

async function secureKey(keyPath) {
  if (process.platform === "win32") {
    const user = process.env.USERNAME
      ? process.env.USERDOMAIN
        ? `${process.env.USERDOMAIN}\\${process.env.USERNAME}`
        : process.env.USERNAME
      : "";
    const result = user
      ? spawnSync("icacls", [keyPath, "/inheritance:r", "/grant:r", `${user}:F`], { stdio: "ignore" })
      : { status: -1 };
    if (result.status !== 0) {
      console.warn(
        `Warning: cannot restrict the permissions of signing key ${
          keyPath
        } (a non-elevated process cannot change a file ACL on Windows). Run this once in an elevated shell: icacls "${
          keyPath
        }" /inheritance:r /grant:r "${user || "%USERDOMAIN%\\%USERNAME%"}:F"`
      );
    }
    return;
  }
  await chmod(keyPath, 0o600).catch((error) => {
    throw new Error(`Cannot restrict signing key ${keyPath}: ${error.message}`);
  });
}

async function cleanOutput(outDir, keyPath) {
  let entries;
  try {
    entries = await readdir(outDir);
  } catch (error) {
    if (error.code === "ENOENT") {
      return;
    }
    throw new Error(`Cannot clean ${outDir}: ${error.message}`, { cause: error });
  }
  for (const entry of entries) {
    if (resolve(outDir, entry) === resolve(keyPath)) {
      continue;
    }
    await rm(join(outDir, entry), { recursive: true, force: true });
  }
}

async function loadKey(keyPath) {
  let privateKey;
  let created = false;
  try {
    privateKey = createPrivateKey(await readFile(keyPath));
  } catch (error) {
    if (error.code !== "ENOENT") {
      throw new Error(`Cannot read signing key ${keyPath}: ${error.message}`, { cause: error });
    }
    ({ privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 }));
    await mkdir(dirname(keyPath), { recursive: true });
    await writeFile(keyPath, privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
    created = true;
  }
  await secureKey(keyPath);
  return { privateKey, created };
}

export async function buildCrx(options = {}) {
  const extensionDir = options.extensionDir ?? defaultExtension;
  const keyPath = options.keyPath ?? defaultKeyPath;
  const outDir = options.outDir ?? defaultOutDir;

  if (options.verify ?? true) {
    const check = spawnSync(process.execPath, [resolve(root, "scripts", "check.js")], {
      cwd: root,
      encoding: "utf-8",
    });
    if (check.error) {
      throw check.error;
    }
    if (check.status !== 0) {
      process.stderr.write(check.stdout ?? "");
      process.stderr.write(check.stderr ?? "");
      throw new Error("Validation failed; fix the reported problem before packaging.");
    }
  }

  let manifest;
  try {
    manifest = JSON.parse(await readFile(join(extensionDir, "manifest.json"), "utf-8"));
  } catch (error) {
    throw new Error(`Cannot read manifest.json in ${extensionDir}: ${error.message}`, { cause: error });
  }
  if (!manifest.version) {
    throw new Error("manifest.json has no version");
  }

  const files = await collectFiles(extensionDir);
  if (!files.some((file) => file.name === "manifest.json")) {
    throw new Error("manifest.json is missing");
  }

  const epoch = Number(process.env.SOURCE_DATE_EPOCH);
  const stamp =
    Number.isFinite(epoch) && epoch > 0
      ? new Date(epoch * 1000)
      : new Date(Math.max(...files.map((file) => file.mtime.getTime())));
  const { time, date } = dosDateTime(stamp);
  const payload = zip(files.map(({ name, data }) => ({ name, data, time, date })));

  const { privateKey, created } = await loadKey(keyPath);
  const publicKey = createPublicKey(privateKey).export({
    type: "spki",
    format: "der",
  });
  const signedHeaderData = bytesField(1, crxIdBytes(publicKey));
  const signature = sign("sha256", signatureMessage(signedHeaderData, payload), privateKey);
  const proof = Buffer.concat([bytesField(1, publicKey), bytesField(2, signature)]);
  const header = Buffer.concat([bytesField(2, proof), bytesField(10_000, signedHeaderData)]);

  const prefix = Buffer.alloc(12);
  prefix.write(CRX_MAGIC, 0, "latin1");
  prefix.writeUInt32LE(CRX_VERSION, 4);
  prefix.writeUInt32LE(header.length, 8);
  const archive = Buffer.concat([prefix, header, payload]);

  const id = verifyCrx(archive, publicKey);
  const entries = readZipEntries(parseCrx(archive).payload);
  if (entries.length !== files.length) {
    throw new Error("Packaged entry count does not match the extension");
  }

  const output = join(outDir, `audion-${manifest.version}.crx`);
  await cleanOutput(outDir, keyPath);
  await mkdir(outDir, { recursive: true });
  await writeFile(output, archive);

  return {
    id,
    version: manifest.version,
    output,
    files: files.length,
    bytes: archive.length,
    createdKey: created ? keyPath : undefined,
  };
}

function parseArguments(argv) {
  const options = { verify: true };
  const value = (index, flag) => {
    const argument = argv[index];
    if (argument === undefined || argument.startsWith("--")) {
      throw new Error(`${flag} needs a value`);
    }
    return argument;
  };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--no-verify") {
      options.verify = false;
    } else if (argument === "--help" || argument === "-h") {
      options.help = true;
    } else if (argument === "--key") {
      options.keyPath = resolve(value((index += 1), argument));
    } else if (argument === "--out") {
      options.outDir = resolve(value((index += 1), argument));
    } else if (argument === "--extension") {
      options.extensionDir = resolve(value((index += 1), argument));
    } else {
      throw new Error(`Unknown argument ${argument}`);
    }
  }
  return options;
}

async function main() {
  const options = parseArguments(process.argv.slice(2));
  if (options.help) {
    console.log(
      "Usage: node scripts/compile.js [--key <pem>] [--out <dir>] [--extension <dir>] [--no-verify]"
    );
    return;
  }
  const summary = await buildCrx(options);
  if (summary.createdKey) {
    console.error(`Generated a new signing key at ${summary.createdKey}. Keep it out of version control.`);
  }
  console.log(summary.id);
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  try {
    await main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
