#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { AriseClient } from "@arise/cli";
import { createServer } from "./server.js";

await createServer(new AriseClient()).connect(new StdioServerTransport());
