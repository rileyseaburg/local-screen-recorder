import { access, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

// Keep the action ledger private; callers only append or save a final result.
export function createProofArtifacts(directory) {
  const actions = [];
  const record = async (action, details = {}) => {
    actions.push({ action, ...details });
    await writeFile(join(directory, 'actions.json'), JSON.stringify(actions, null, 2));
    console.log(action, JSON.stringify(details));
  };
  return {
    record,
    async approval(name) {
      await record(`Waiting for ${name} after artifact inspection`);
      const deadline = Date.now() + 60 * 60 * 1000;
      while (Date.now() < deadline) {
        try {
          await access(join(directory, name));
          return;
        } catch {}
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
      throw new Error('Review gate timed out');
    },
    async saveResult(details) {
      await writeFile(
        join(directory, 'result.json'),
        JSON.stringify({ ...details, actions }, null, 2),
      );
    },
  };
}
