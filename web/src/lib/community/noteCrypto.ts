// Loaded only when opening encrypted notes. This module does no I/O.
// The only secrets returned to the UI are the unlocked key and displayed text.
import * as pgp from 'openpgp'

export type NoteKey = { publicKey:string; protectedKey:string }
export type Reader = { id:string; publicKey:string }
export type Note = {
  id:string; authorId:string; created:string; share:string | null; ciphertext:string | null; missing:string[]
}
export type Inbox = { readers:Reader[]; notes:Note[] }

const protection = { s2kIterationCountByte:255 }
const limits = { maxDecompressedMessageSize:32768 }

export async function unlock(key:NoteKey, passphrase:string) {
  const privateKey = await pgp.readPrivateKey({ armoredKey:key.protectedKey })
  if (privateKey.getKeys().some(k => k.isDecrypted()) || privateKey.toPublic().armor() !== key.publicKey)
    throw new Error('Invalid notes key.')
  return pgp.decryptKey({ privateKey, passphrase })
}

export async function enroll(passphrase:string, imported?:string) {
  if (passphrase.length < 12 || passphrase.length > 256) throw new Error('Use a longer passphrase.')
  let key:NoteKey
  if (imported) {
    // Never upload file contents directly. Verify the password and re-protect
    // every secret packet, including subkeys, before serializing.
    const original = await pgp.readPrivateKey({armoredKey:imported})
    if (original.keyPacket.version !== 4 || original.getKeys().some(k => k.isDecrypted()))
      throw new Error('Choose a password-protected version 4 secret key.')
    const unlocked = await pgp.decryptKey({privateKey:original, passphrase})
    const protectedKey = await pgp.encryptKey({privateKey:unlocked, passphrase, config:protection})
    key = { publicKey:protectedKey.toPublic().armor(), protectedKey:protectedKey.armor() }
  } else {
    const generated = await pgp.generateKey({
      type:'ecc', curve:'curve25519Legacy', userIDs:[{name:'Sondergraph family notes'}],
      passphrase, config:protection
    })
    key = { publicKey:generated.publicKey, protectedKey:generated.privateKey }
  }
  const unlocked = await unlock(key, passphrase)
  await unlocked.getEncryptionKey()
  return { key, unlocked }
}

async function recipients(readers:Reader[]) {
  return Promise.all(readers.map(async reader => {
    const key = await pgp.readKey({armoredKey:reader.publicKey})
    if (key.isPrivate() || key.keyPacket.version !== 4) throw new Error('Invalid public key.')
    return {id:reader.id, key}
  }))
}

async function wrap(sessionKey:pgp.SessionKey, keys:Awaited<ReturnType<typeof recipients>>) {
  const shares:Record<string,string> = Object.create(null)
  for (const {id,key} of keys)
    shares[id] = await pgp.encryptSessionKey({...sessionKey, encryptionKeys:key})
  return shares
}

// Each note has an independent session key. An enrolled author needs only
// public keys to write, even when their own secret key is locked.
export async function encryptNote(ancestorId:string, authorId:string, text:string, readers:Reader[]) {
  const id = crypto.randomUUID()
  const keys = await recipients(readers)
  const sessionKey = await pgp.generateSessionKey({encryptionKeys:keys.map(k => k.key)})
  try {
    const message = await pgp.createMessage({text:JSON.stringify({id, ancestorId, authorId, text})})
    const ciphertext = await pgp.encrypt({message, sessionKey})
    return {id, ciphertext, shares:await wrap(sessionKey, keys)}
  } finally {
    sessionKey.data.fill(0)
  }
}

export async function readNote(ancestorId:string, note:Note, privateKey:pgp.PrivateKey, readers:Reader[]) {
  const [key] = await pgp.decryptSessionKeys({
    message:await pgp.readMessage({armoredMessage:note.share!, config:limits}), decryptionKeys:privateKey
  })
  if (!key?.algorithm) throw new Error('Invalid session key.')
  try {
    const sessionKey = {algorithm:key.algorithm, data:key.data}
    const message = await pgp.readMessage({armoredMessage:note.ciphertext!, config:limits})
    const {data} = await pgp.decrypt({message, sessionKeys:sessionKey, config:limits})
    const body = JSON.parse(data)
    if (body.id !== note.id || body.ancestorId !== ancestorId || body.authorId !== note.authorId ||
        typeof body.text !== 'string' || body.text.length > 5000) throw new Error('Note does not match this ancestor.')
    // Only forward the authenticated session key, never the plaintext.
    const missing = readers.filter(r => note.missing.includes(r.id))
    // An expired or unsupported new key must not stop existing readers
    // from viewing a note they have already decrypted.
    let shares:Record<string,string> | null = null
    try { shares = await wrap(sessionKey, await recipients(missing)) }
    catch { /* The dialog reports the pending grant separately. */ }
    return {text:body.text as string, shares}
  } finally {
    key.data.fill(0)
  }
}
