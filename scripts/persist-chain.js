const fs = require("fs");
const path = require("path");
const { subtask } = require("hardhat/config");
const { TASK_NODE_GET_PROVIDER } = require("hardhat/builtin-tasks/task-names");

/*
 * `npx hardhat node` forgets everything when it stops. This saves each block's
 * time and signed transactions to a file, and replays them on the next start.
 * Same transactions at the same times give the same contracts, ids, hashes
 * and events, so the Firestore records still match the chain.
 * Delete the file to start from an empty chain.
 */
const FILE = process.env.CHAIN_HISTORY_FILE || path.join(__dirname, "..", "chain-data", "localhost.jsonl");

const hex = (n) => "0x" + n.toString(16);

/** The signed bytes of a transaction, as first sent to the node. */
function toRaw(tx) {
  const { Transaction } = require("ethers");
  const type = Number(tx.type);
  const signed = Transaction.from({
    type,
    to: tx.to,
    nonce: Number(tx.nonce),
    gasLimit: tx.gas,
    data: tx.input,
    value: tx.value,
    chainId: tx.chainId,
    accessList: type === 0 ? undefined : tx.accessList,
    ...(type === 2 ? { maxFeePerGas: tx.maxFeePerGas, maxPriorityFeePerGas: tx.maxPriorityFeePerGas } : { gasPrice: tx.gasPrice }),
    signature: { r: tx.r, s: tx.s, v: tx.v },
  });
  if (signed.hash !== tx.hash) throw new Error(`transaction ${tx.hash} can't be saved`);
  return signed.serialized;
}

async function replay(request, blocks) {
  await request("evm_setAutomine", [false]);
  for (const [i, block] of blocks.entries()) {
    if (i === 0) continue; // genesis: its time is set through initialDate
    for (const raw of block.txs) await request("eth_sendRawTransaction", [raw]);
    await request("evm_mine", [block.t]);
    const mined = await request("eth_getBlockByNumber", [hex(i), false]);
    if (mined.transactions.length !== block.txs.length) throw new Error(`block ${i} did not replay`);
  }
  await request("evm_setAutomine", [true]);
  // The clock is still at the last saved block; bring it back to now.
  const behind = Math.floor(Date.now() / 1000) - blocks[blocks.length - 1].t;
  if (behind > 0) await request("evm_increaseTime", [behind]);
}

async function record(provider, request, from) {
  let next = from;
  let queue = Promise.resolve();
  const save = async () => {
    const latest = Number(await request("eth_blockNumber"));
    for (; next <= latest; next++) {
      const b = await request("eth_getBlockByNumber", [hex(next), true]);
      fs.appendFileSync(FILE, JSON.stringify({ t: Number(b.timestamp), txs: b.transactions.map(toRaw) }) + "\n");
    }
  };
  const run = () =>
    (queue = queue.then(save).catch((err) => console.error(`\nCHAIN HISTORY NOT SAVED from block ${next}: ${err.message}\n`)));
  provider.on("message", (m) => m.type === "eth_subscription" && run());
  await request("eth_subscribe", ["newHeads"]);
  await run();
}

subtask(TASK_NODE_GET_PROVIDER, async (args, hre, runSuper) => {
  if (args.forkUrl || hre.config.networks.hardhat.forking) return runSuper(args);

  const blocks = fs.existsSync(FILE) ? fs.readFileSync(FILE, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
  if (blocks.length > 0) hre.config.networks.hardhat.initialDate = new Date(blocks[0].t * 1000).toISOString();

  const provider = await runSuper(args);
  const request = (method, params = []) => provider.request({ method, params });
  await request("hardhat_setLoggingEnabled", [false]);
  if (blocks.length > 0) {
    try {
      await replay(request, blocks);
    } catch (err) {
      throw new Error(`Could not restore the saved chain: ${err.message}. Move ${FILE} away to start from an empty chain.`);
    }
    console.log(`Restored ${blocks.length - 1} blocks from ${path.relative(process.cwd(), FILE)}\n`);
  }
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  await record(provider, request, blocks.length);
  await request("hardhat_setLoggingEnabled", [true]);
  return provider;
});
