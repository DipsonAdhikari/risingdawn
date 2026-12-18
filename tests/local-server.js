const { createLocalVercelServer } = require("./support/local-vercel");

const server = createLocalVercelServer();
server.start().then((url) => {
  console.log(`Synthetic local Vercel-style server: ${url}`);
  console.log("Fixtures only; Dusk member mode is mock. Bind address is 127.0.0.1.");
  const stop = () => server.close(() => process.exit(0));
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}).catch((error) => {
  console.error("Could not start local fixture server:", error.message);
  process.exitCode = 1;
});
