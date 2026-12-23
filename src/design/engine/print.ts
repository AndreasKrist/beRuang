import { readProfile, type PrintProfile } from '../model/icc';
import file from '../assets/icc/FOGRA39L_coated.icc?url';

let loading: Promise<PrintProfile> | null = null;
/** FOGRA39: offset printing on coated paper, what most print shops here and in Europe ask for. Fetched the first time it is needed. */
export function printProfile(): Promise<PrintProfile> {
  loading ??= fetch(file).then(async (r) => {
    if (!r.ok) throw new Error('no-profile');
    return readProfile(new Uint8Array(await r.arrayBuffer()));
  });
  loading.catch(() => { loading = null; });
  return loading;
}
