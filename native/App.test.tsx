import { expect, open, test } from "nsh/test";

test("mostra o SoundBoard e a busca por tags", async () => {
  const app = await open("./App.tsx");
  expect(app.texts()).toContain("SoundBoard");
});
