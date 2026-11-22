#!/usr/bin/env bun
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { AriseApi } from "@arise/cli";
import { createServer } from "./server.js";

await createServer(new AriseApi()).connect(new StdioServerTransport());
