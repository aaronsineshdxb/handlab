import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import FormField from "./FormField";

describe("FormField", () => {
  it("binds the visible label to the control via htmlFor and id", () => {
    const html = renderToStaticMarkup(
      <FormField label="Class code" id="code-field">
        {(props) => <input {...props} />}
      </FormField>,
    );

    expect(html).toContain(
      '<label for="code-field" class="form-field__label">Class code</label>',
    );
    expect(html).toContain('<input id="code-field"/>');
    expect(html).not.toContain("aria-invalid");
    expect(html).not.toContain("aria-describedby");
  });

  it("wires error before hint in aria-describedby and marks control invalid", () => {
    const html = renderToStaticMarkup(
      <FormField
        label="Class code"
        id="code-field"
        hint="5-character code"
        error="Class not found"
      >
        {(props) => <input {...props} />}
      </FormField>,
    );

    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain(
      'aria-describedby="code-field-error code-field-hint"',
    );
    expect(html).toContain(
      '<p id="code-field-hint" class="form-field__hint">5-character code</p>',
    );
    expect(html).toContain(
      '<p id="code-field-error" role="alert" class="form-field__error">Class not found</p>',
    );
  });

  it("composes external describedBy before hint", () => {
    const html = renderToStaticMarkup(
      <FormField
        label="Class code"
        id="code-field"
        hint="5-character code"
        invalid
        describedBy="form-error"
      >
        {(props) => <input {...props} />}
      </FormField>,
    );

    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('aria-describedby="form-error code-field-hint"');
  });

  it("omits role=alert when announceError is false while preserving id and aria-describedby", () => {
    const html = renderToStaticMarkup(
      <FormField
        label="Answer"
        id="num-field"
        error="Not quite — try again."
        announceError={false}
      >
        {(props) => <input {...props} />}
      </FormField>,
    );

    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('aria-describedby="num-field-error"');
    expect(html).toContain(
      '<p id="num-field-error" class="form-field__error">Not quite — try again.</p>',
    );
    expect(html).not.toContain('role="alert"');
  });
});
