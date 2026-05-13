import { useEffect, useRef } from 'react';
import {
  createThirdPartyWorker,
  type ThirdPartyWorkerClient,
  type ThirdPartyWorkerClientOptions,
} from '../lib/thirdPartyWorker';

/**
 * Dedicated worker-backed client lifecycle for React.
 *
 * @remarks Defaults are evaluated on whichever render first creates the client;
 * pass explicit stable configuration from the parent tree if runtime changes matter.
 */
export function useThirdPartyWorker(
  options?: ThirdPartyWorkerClientOptions,
): ThirdPartyWorkerClient {
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const clientRef = useRef<ThirdPartyWorkerClient | null>(null);

  let client = clientRef.current;
  if (!client) {
    client = createThirdPartyWorker(optionsRef.current ?? {});
    clientRef.current = client;
  }

  useEffect(() => {
    return (): void => {
      clientRef.current?.terminate();
      clientRef.current = null;
    };
  }, []);

  return client;
}
