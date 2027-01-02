import assert from "node:assert/strict";
import { test } from "node:test";

import {
  hasHiddenParts,
  haveSameOrigin,
  pageAt,
  withoutQuery,
  withoutSecrets,
  withoutSecretsIn,
  withoutValues,
} from "./url.ts";

test("The state of a page was offered to a page of another origin.", () => {
  const page = "http://localhost:4000/a";
  assert.equal(haveSameOrigin(page, "http://localhost:4000/b?c=1"), true);
  const others = ["https://localhost:4000/a", "http://localhost:4001/a", "http://example.org/", ""];
  assert.deepEqual(
    others.filter((one) => haveSameOrigin(page, one)),
    [],
  );
  const local = "file:///home/a/orders.html";
  const strangers = ["file:///home/b/other.html", "data:text/html,a", "about:srcdoc"];
  assert.deepEqual(
    strangers.filter((one) => haveSameOrigin(local, one) || haveSameOrigin("about:srcdoc", one)),
    [],
  );
  assert.equal(haveSameOrigin(local, `${local}?tab=2`), true);
});

test("a URL keeps what names the page, and loses what opens it", () => {
  const cases = {
    "http://anna:pw@localhost:5173/a?tab=2": "http://localhost:5173/a?tab=2",
    "http://localhost/a?access_token=abc&tab=2": "http://localhost/a?access_token=hidden&tab=2",
    "http://localhost/a?code=1&barcode=2": "http://localhost/a?code=hidden&barcode=2",
    "http://localhost/#id_token=abc&view=list": "http://localhost/#id_token=hidden&view=list",
    "http://localhost/a?jwt=abc&SAMLResponse=abc&accessKey=abc&otp=1&sid=1":
      "http://localhost/a?jwt=hidden&SAMLResponse=hidden&accessKey=hidden&otp=hidden&sid=hidden",
    "http://localhost/a?ticket=ST-1-abc&state=eyJhbGci.eyJzdWIi.c2ln":
      "http://localhost/a?ticket=hidden&state=hidden",
    "http://localhost/a?ticket=42&side=left": "http://localhost/a?ticket=42&side=left",
    "http://localhost/a?next=/cb?token=abc&tab=2": "http://localhost/a?next=/cb?token=hidden&tab=2",
    "http://localhost/a?next=%252Fcb%253Ftoken%253Dabc":
      "http://localhost/a?next=%252Fcb%253Ftoken%253Dhidden",
    "http://localhost/a?next=https%3A%2F%2Fanna%3Apw%40host%2F&x=1":
      "http://localhost/a?next=https%3A%2F%2Fhost%2F&x=1",
    "http://localhost/a?oobCode=abc&postSid=1&barcode=2":
      "http://localhost/a?oobCode=hidden&postSid=hidden&barcode=2",
    "http://localhost/a?next=%2Fcb%3Ftoken%3Dabc%26name%3DJos%E9":
      "http://localhost/a?next=%2Fcb%3Ftoken%3Dhidden%26name%3DJos%25E9",
    "http://localhost/a?next=https%3A%2F%2Fanna%3Ap%252Fw%40h%2F":
      "http://localhost/a?next=https%3A%2F%2Fh%2F",
    "http://localhost/a?next=/cb?token=a%26quince": "http://localhost/a?next=/cb?token=hidden",
    "http://localhost/a?next=%2Fcb%3Fto%256Ben%3Da%2526quince":
      "http://localhost/a?next=%2Fcb%3Fto%256Ben%3Dhidden",
    "http://localhost/app;token=a%26quince/list": "http://localhost/app;token=hidden/list",
    "http://localhost/app;sid=abc/list": "http://localhost/app;sid=hidden/list",
    "http://localhost/a?a=1;code=abc": "http://localhost/a?a=1;code=hidden",
    "http://localhost/a?a=1;token=ab;cd&tab=2": "http://localhost/a?a=1;token=hidden&tab=2",
    "http://localhost/app;jsessionid=1A2B3C/list": "http://localhost/app;jsessionid=hidden/list",
    "http://localhost/go/https%3A%2F%2Fanna%3Apw%40h%2Fcb%3Ftoken%3Dabc":
      "http://localhost/go/https:%2F%2Fh%2Fcb%3Ftoken=hidden",
    "http://localhost/go/https://anna:pw@h/cb": "http://localhost/go/https://h/cb",
    "http://localhost/go/https:/anna:pw@h/cb": "http://localhost/go/https:/h/cb",
    "http://localhost/#/go/https://anna:pw@h/cb": "http://localhost/#/go/https://h/cb",
    "http://localhost/go/https%253A%252F%252Fanna%253Apw%2540h%252Fcb%253Ftoken%253Dabc":
      "http://localhost/go/https:%252F%252Fh%252Fcb%253Ftoken=hidden",
    "http://localhost/#/go/https%253A%252F%252Fanna%253Apw%2540h%252Fcb%253Ftoken%253Dabc":
      "http://localhost/#/go/https:%252F%252Fh%252Fcb%253Ftoken=hidden",
    "http://localhost/a?passphrase=x&compass=y&passcode=1&pass=z":
      "http://localhost/a?passphrase=hidden&compass=y&passcode=hidden&pass=hidden",
    "http://localhost/a?q=%2525252525252561": "http://localhost/a?q=hidden",
    "http://<host>/cb?token=abc&tab=2": "http://<host>/cb?token=hidden&tab=2",
    "http://anna:pw@<host>/cb": "http://<host>/cb",
    "mailto:ada@example.com?subject=a": "mailto:hidden?subject=a",
    "http://localhost/a?next=%2Fcb%3Ftoken%3Dabc": "http://localhost/a?next=%2Fcb%3Ftoken%3Dhidden",
    "http://localhost/a?next=%2Fcb%3Fn%3D1&off=5%": "http://localhost/a?next=%2Fcb%3Fn%3D1&off=5%",
    "http://localhost/reset/eyJhbGci.eyJzdWIi.c2ln/new": "http://localhost/reset/hidden/new",
    "http://localhost/invite/ghp_abcdefgh1234?eyJhbGci.eyJzdWIi.c2ln&list":
      "http://localhost/invite/hidden?hidden&list",
    "http://localhost/#/reset/eyJhbGci.eyJzdWIi.c2ln": "http://localhost/#/reset/hidden",
    "http://localhost/caf%C3%A9/a%2Fb": "http://localhost/caf%C3%A9/a%2Fb",
    "about:srcdoc": "about:srcdoc",
  };
  for (const [url, shown] of Object.entries(cases)) {
    assert.equal(withoutSecrets(url), shown);
  }
  assert.equal(
    withoutSecretsIn('at "http://a/?token=1" and http://<b>/?token=2, twice'),
    'at "http://a/?token=hidden" and http://<b>/?token=hidden twice',
  );
  assert.equal(withoutQuery("mailto:ada@example.com"), "mailto:");
  assert.ok(hasHiddenParts("http://localhost/a?next=%252Fcb%253Ftoken%253Dhidden"));
  assert.ok(hasHiddenParts(withoutSecrets("http://localhost/reset/eyJhbGci.eyJzdWIi.c2ln")));
  assert.ok(!hasHiddenParts("http://localhost/caf%C3%A9?tab=2"));
});

test("the values of a URL can all be hidden, and the names stay", () => {
  const cases = {
    "http://localhost/find/a?q=marzipan&tab=2": "http://localhost/find/a?q=hidden&tab=hidden",
    "http://localhost/?marzipan&q=a=b": "http://localhost/?hidden&q=hidden",
    "http://localhost/#/find/marzipan?q=a": "http://localhost/#hidden?q=hidden",
    "http://localhost/#q=a%26b&tab=": "http://localhost/#q=hidden&tab=hidden",
    "http://anna:pw@localhost/find": "http://localhost/find",
    "about:srcdoc": "about:srcdoc",
  };
  for (const [url, shown] of Object.entries(cases)) {
    assert.equal(withoutValues(url), shown);
  }
});

test("a place on a page is no page of its own, unless the application made it one", () => {
  assert.equal(pageAt("http://localhost/a?tab=2#prices"), "http://localhost/a?tab=2");
  assert.equal(pageAt("http://localhost/#/bays"), "http://localhost/#/bays");
  assert.equal(pageAt("about:srcdoc"), "about:srcdoc");
});
