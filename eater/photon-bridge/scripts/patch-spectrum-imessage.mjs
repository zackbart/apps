import { readFile, writeFile } from 'node:fs/promises'

const packageFile = new URL('../node_modules/@spectrum-ts/imessage/dist/index.js', import.meta.url)
const source = await readFile(packageFile, 'utf8')
const replacements = [
  {
    name: 'empty poll title',
    original: '\t\ttitle: input.title,\n',
    patched: '\t\ttitle: input.title.trim() || "Poll",\n',
  },
  {
    name: 'user-added poll option',
    original: `const toPollDeltaMessages = async (client, pollCache, event, phone) => {
\tif (isVotedPollEvent(event)) return toPollOptionMessage(client, pollCache, event, phone);
\tif (isUnvotedPollEvent(event)) return toPollOptionMessage(client, pollCache, event, phone);
\treturn [];
};`,
    patched: `const toPollDeltaMessages = async (client, pollCache, event, phone) => {
\tif (isVotedPollEvent(event)) return toPollOptionMessage(client, pollCache, event, phone);
\tif (isUnvotedPollEvent(event)) return toPollOptionMessage(client, pollCache, event, phone);
\tif (event.delta.type === "optionAdded") {
\t\tconst sender = toSenderRef(event.actor);
\t\tconst optionInfo = event.delta.options.findLast((option) => option.creatorHandle === event.actor?.address) ?? event.delta.options.at(-1);
\t\tif (!(sender.id && optionInfo?.optionIdentifier)) return [];
\t\tconst cached = pollCache.get(event.pollMessageGuid) ?? await resolvePoll(client, pollCache, event);
\t\tif (!cached) return [];
\t\tconst message = buildPollOptionMessage({
\t\t\tcached,
\t\t\tchatGuid: event.chatGuid,
\t\t\tevent,
\t\t\toptionId: optionInfo.optionIdentifier,
\t\t\tphone,
\t\t\tselected: true,
\t\t\tsender
\t\t});
\t\treturn message ? [message] : [];
\t}
\treturn [];
};`,
  },
]

let updated = source
for (const replacement of replacements) {
  if (updated.includes(replacement.patched)) continue

  const matches = updated.split(replacement.original).length - 1
  if (matches !== 1) {
    throw new Error(`Expected one Spectrum ${replacement.name} target, found ${matches}`)
  }
  updated = updated.replace(replacement.original, replacement.patched)
}

if (updated !== source) await writeFile(packageFile, updated)
console.log('Patched Spectrum poll compatibility.')
