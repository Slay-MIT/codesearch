import Form from "next/form";

/**
 * A plain GET form: submitting navigates to `/?q=...`, so every search has a
 * shareable URL and the back button works. `next/form` does that navigation on the
 * client (no full reload) and falls back to a normal form submit without JS.
 */
export function SearchForm({ defaultValue }: { defaultValue: string }) {
  return (
    <Form action="/" role="search" className="flex gap-2">
      <input
        name="q"
        type="search"
        defaultValue={defaultValue}
        maxLength={200} // the api rejects longer queries
        placeholder="Search code, e.g. retry with backoff"
        aria-label="Search query"
        autoFocus
        className="min-w-0 flex-1 rounded-lg border border-zinc-300 bg-white px-4 py-2.5 text-base shadow-sm outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/30 dark:border-zinc-700 dark:bg-zinc-900"
      />
      <button
        type="submit"
        className="rounded-lg bg-indigo-600 px-5 py-2.5 font-medium text-white shadow-sm hover:bg-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/50"
      >
        Search
      </button>
    </Form>
  );
}
