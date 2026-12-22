import { PROTOCOL_VERSION } from "../../../protocols/v2/index.ts";

/**
 * The night waits for the TV as well as an iPad (#1195). Most specs drive an iPad and look at the
 * Story board later, or never, so their table has a TV on already: this socket, which only watches.
 * It resolves once the host has welcomed it. It closes with the host.
 */
export const turnTvOn = async (port: number): Promise<void> => {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  await new Promise<void>((resolve, reject) => {
    socket.onerror = () => reject(new Error(`No TV: the host on ${port} refused the socket.`));
    socket.onopen = () => {
      socket.send(
        JSON.stringify({
          v: PROTOCOL_VERSION,
          type: "hello",
          payload: { role: "storyboard", clientLabel: "Story board", formFactor: "mac" },
        }),
      );
    };
    socket.onmessage = () => resolve();
  });
};
