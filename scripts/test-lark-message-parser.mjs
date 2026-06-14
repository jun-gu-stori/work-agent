import {
  extractMessagesFromPayload,
  countMessagesFromPayload,
} from "./lib/lark-cli.mjs";

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const fixture = {
  data: {
    messages: [
      {
        message_id: "m1",
        sender: { id: "ou_x" },
        body: { content: "hello" },
      },
    ],
  },
};

assert(extractMessagesFromPayload(fixture).length === 1, "data.messages length");
assert(countMessagesFromPayload(fixture) === 1, "data.messages count");

const messagesRoot = { messages: [{ message_id: "m2" }] };
assert(extractMessagesFromPayload(messagesRoot).length === 1, "messages root");
assert(countMessagesFromPayload(messagesRoot) === 1, "messages count");

const itemsRoot = { items: [{ message_id: "m3" }] };
assert(extractMessagesFromPayload(itemsRoot).length === 1, "items root");

const arrayRoot = [{ message_id: "m4" }];
assert(extractMessagesFromPayload(arrayRoot).length === 1, "array root");

console.log("test:lark-message-parser ok");
