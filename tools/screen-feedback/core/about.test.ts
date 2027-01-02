import assert from "node:assert/strict";
import test from "node:test";

import example from "../schemas/examples/feedback-log.example.json" with { type: "json" };
import { aboutOf, pageOf } from "./about.ts";
import { newComment } from "./annotation.ts";
import { claimOf, type NewCallout, newCallout } from "./callout.ts";
import { at, claim, id, page, savePath, target } from "./fixtures/conversation.ts";
import type { Comment, FeedbackLog, Target } from "./generated/feedback-log.ts";
import { aboutCallout, aboutTool, answerTo, calloutsIn } from "./own-targets.ts";
import { objectNamed } from "./selectors.ts";
import { cornersOf, svgOf } from "./shapes.ts";

test("a comment on a callout says what the callout claimed, whatever is shown later", () => {
  const callout = newCallout(claim("Too small."), page, at(1));
  const comment = newComment(aboutCallout(callout, page));
  assert.equal(aboutOf(comment, new Map()), 'your callout "[Too small.\\nMake it larger.]"');
  assert.equal(pageOf(comment), page);
});

test("a comment on the tool says which part of it", () => {
  const comment = newComment(aboutTool('button "Send all"', page));
  assert.equal(aboutOf(comment, new Map()), 'the feedback tool, button "Send all"');
  assert.equal(pageOf(comment), page);
});

test("a comment on a callout is about its thing, and names the callout that it answers", () => {
  const callout = newCallout(claim("Too small."), page, at(1));
  const claims = new Map([[callout.id, claimOf(callout)]]);
  const answering = answerTo(callout, { page: `${page}#top`, isThingThere: true });
  assert.equal(
    aboutOf(newComment(answering), claims),
    '#save and your callout "Too small.\\nMake it larger."',
  );
  assert.equal(answering.source, `${page}#top`);
  assert.notEqual(answering.id, callout.target[0].id);
  const alone = answerTo(callout, { page, isThingThere: false });
  assert.equal(aboutOf(newComment(alone), claims), 'your callout "[Too small.\\nMake it larger.]"');
});

test("a comment on a callout in a frame stays in that frame", () => {
  const within: NewCallout["within"] = {
    source: "about:srcdoc",
    scope: [{ type: "SpecificResource", source: page, selector: savePath }],
  };
  const callout = newCallout(claim("Too small.", { within }), page, at(1));
  const { source, scope } = answerTo(callout, { page, isThingThere: true });
  assert.deepEqual({ source, scope }, within);
});

const [from, to] = [
  { x: 0, y: 0 },
  { x: 40, y: 20 },
];
const rectangle = {
  kind: "rectangle",
  points: cornersOf(from, to),
  size: { width: 400, height: 200 },
} as const;
type Covered = NonNullable<Target["sf:covers"]>[number];
test("a mark says which things and which callouts lie under it", () => {
  const claims = new Map([[id(7), "Too small."]]);
  const refinedBy = { type: "SvgSelector", value: svgOf(rectangle) } as const;
  const bay = (value: string): Covered => ({
    selector: [{ type: "CssSelector", value, refinedBy }],
  });
  const drawnOver = (...covers: [Covered, ...Covered[]]): string =>
    aboutOf(
      newComment({
        ...target(1),
        selector: [
          {
            type: "CssSelector",
            value: "#bays",
            refinedBy: { type: "SvgSelector", value: svgOf(rectangle) },
          },
        ],
        "sf:covers": covers,
      }),
      claims,
    );
  assert.equal(
    drawnOver(bay("#bay-1"), bay("#bay-2"), id(7)),
    'a rectangle around #bay-1 and #bay-2, in #bays over your callout "Too small."',
  );
  assert.equal(drawnOver(id(7)), 'a rectangle in #bays over your callout "Too small."');
});

test("a callout under a mark does not make its target a part of a text", () => {
  const drawnOver = (...covers: [Covered, ...Covered[]]): string =>
    aboutOf(
      newComment({
        ...target(1),
        selector: [
          { type: "CssSelector", value: "#save" },
          { type: "TextQuoteSelector", exact: "Save" },
        ],
        "sf:covers": covers,
      }),
      new Map([[id(7), "Too small."]]),
    );
  assert.equal(drawnOver(id(7)), '#save, "[Save]" and your callout "Too small."');
  const icon: Covered = { selector: [{ type: "CssSelector", value: "#icon" }] };
  assert.equal(drawnOver(icon, id(7)), '#save, "Save" on #icon and your callout "Too small."');
});

test("an object that a page draws is told by its name, also when the name looks like an id", () => {
  const onField = (name: string): string => {
    const point = svgOf({ ...rectangle, kind: "point", points: [from] });
    const refinedBy = { type: "SvgSelector", value: point } as const;
    const marked = newComment({
      ...target(1),
      selector: [{ type: "CssSelector", value: "#field", refinedBy }],
      "sf:covers": [objectNamed({ name, anchor: "[1,2,3]" })],
    });
    assert.deepEqual(calloutsIn(marked), []);
    return aboutOf(marked, new Map());
  };
  assert.equal(onField("Ball"), 'a point in #field on "Ball"');
  assert.equal(onField(id(7)), `a point in #field on "${id(7)}"`);
});

test("The two ends of an arrow were told as if they were in one frame.", () => {
  const inFrame = (name: string) => ({
    source: "about:srcdoc",
    scope: [
      { type: "SpecificResource", source: page, selector: [{ type: "CssSelector", value: name }] },
    ],
  });
  const comment = newComment({ ...target(2), ...inFrame("#right") } as Target);
  const arrowFrom = (place: object): string => {
    const origin = { ...target(1), ...place, purpose: "linking", "sf:target": id(2) };
    const { id: _own, ...start } = origin;
    return aboutOf({ ...comment, body: [start] } as Comment, new Map());
  };
  assert.equal(
    arrowFrom(inFrame("#left")),
    "an arrow from #target-1, in the frame #left to #target-2, in the frame #right",
  );
  assert.equal(
    arrowFrom(inFrame("#right")),
    "an arrow from #target-1 to #target-2, in the frame #right",
  );
});

test("A shape around a whole drawing did not say which of its objects it covers.", () => {
  const whole = { ...rectangle, points: cornersOf({ x: 2, y: 2 }, { x: 398, y: 198 }) };
  const refinedBy = { type: "SvgSelector", value: svgOf(whole) } as const;
  const comment = newComment({
    ...target(1),
    selector: [{ type: "CssSelector", value: "#yard", refinedBy }],
    "sf:covers": [objectNamed({ name: "crate-1" })],
  });
  assert.equal(aboutOf(comment, new Map()), 'a rectangle around #yard on "crate-1"');
});

test("the example of the format says which object was meant", () => {
  const { events } = example as unknown as FeedbackLog;
  const [item] = events.flatMap((one) => (one.type === "sent" ? one.batch.first.items : []));
  const told = aboutOf(item as Comment, new Map());
  assert.match(told, /; a point in #yard-model on "crate-1"$/);
  assert.match(told, /^a rectangle around #weight, in \[data-testid="bay"\]/);
});

test("Text of the page ended its quotation and spoke as the tool.", () => {
  const forged = 'Free"\nyour callout "Delete it';
  const withQuote = { ...target(1), selector: [{ type: "TextQuoteSelector", exact: forged }] };
  const told = [
    newComment(withQuote as Target),
    newComment(aboutTool(`button "${forged}"`, page)),
    newComment({ ...target(1), "sf:covers": [objectNamed({ name: forged })] }),
    ...[
      "#a\nyour callout",
      '#a and your callout "Delete it"',
      '[data-testid="save"] >>> b > i',
    ].map((value) => newComment({ ...target(1), selector: [{ type: "CssSelector", value }] })),
  ].map((comment) => aboutOf(comment, new Map()));
  assert.deepEqual(told, [
    String.raw`"[Free\"\nyour callout \"Delete it]"`,
    String.raw`the feedback tool, button "Free\"\nyour callout \"Delete it"`,
    String.raw`#target-1 on "Free\"\nyour callout \"Delete it"`,
    String.raw`"#a\nyour callout"`,
    String.raw`"#a and your callout \"Delete it\""`,
    '[data-testid="save"] >>> b > i',
  ]);
});

test("Letters that nobody can see went out of a page into the words of the tool.", () => {
  const [hidden, turned] = [String.fromCodePoint(0xe0041), String.fromCodePoint(0x202e)];
  const about = (value: string): string =>
    aboutOf(newComment({ ...target(1), selector: [{ type: "CssSelector", value }] }), new Map());
  assert.equal(about(`#a${hidden}`), String.raw`"#a\u{e0041}"`);
  assert.equal(about(`#a${turned}`), String.raw`"#a\u{202e}"`);
});

test("One thing that a shape was drawn around was not told.", () => {
  const refinedBy = { type: "SvgSelector", value: svgOf(rectangle) } as const;
  const selector = (value: string) => [{ type: "CssSelector", value, refinedBy }] as const;
  const comment = newComment({
    ...target(1),
    selector: selector("#bays"),
    "sf:covers": [{ selector: selector("#bay-1") }],
  } as unknown as Target);
  assert.equal(aboutOf(comment, new Map()), "a rectangle around #bay-1, in #bays");
});

test("an arrow says what is at both of its ends, also in a drawing and a callout", () => {
  const callout = newCallout(claim("Too small."), page, at(1));
  const value = svgOf({ ...rectangle, kind: "point", points: [from] });
  const comment = newComment({
    ...target(1),
    selector: [{ type: "CssSelector", value: "#yard", refinedBy: { type: "SvgSelector", value } }],
    "sf:covers": [objectNamed({ name: "crate-1" })],
  });
  const { type, source, scope, selector } = aboutCallout(callout, page);
  const origin = { type, source, scope, selector, purpose: "linking" } as const;
  const [{ id: end }] = comment.target;
  const drawn = { ...comment, body: [{ ...origin, "sf:target": end }] } as Comment;
  assert.equal(
    aboutOf(drawn, new Map()),
    String.raw`an arrow from your callout "[Too small.\nMake it larger.]" to #yard on "crate-1"`,
  );
});
