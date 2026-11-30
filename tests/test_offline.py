import unittest
from news_update import parse_feed, parse_date
from generate_briefing import render_briefing


class OfflineChecks(unittest.TestCase):
    def test_rss_fallback_link_and_utc_date(self):
        xml = b'<rss><channel><item><title>A</title><guid>https://example.com/a#part</guid><pubDate>Mon, 30 Nov 2026 10:00:00 +0330</pubDate><description>&lt;b&gt;New&lt;/b&gt; release</description></item></channel></rss>'
        items = list(parse_feed(xml, 'Synthetic feed', 'https://example.com/feed'))
        self.assertEqual(items[0]['url'], 'https://example.com/a')
        self.assertEqual(items[0]['published_at'], '2026-11-30T06:30:00+00:00')
        self.assertEqual(items[0]['excerpt'], 'New release')

    def test_atom_skips_bad_dates_and_non_http_links(self):
        xml = b'<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>A</title><link href="/a"/><updated>2026-11-30T10:00:00Z</updated></entry><entry><title>B</title><link href="javascript:bad"/><updated>2026-11-30T10:00:00Z</updated></entry></feed>'
        items = list(parse_feed(xml, 'Synthetic feed', 'https://example.com/feed'))
        self.assertEqual([x['url'] for x in items], ['https://example.com/a'])
        self.assertIsNone(parse_date('not a date'))

    def test_generation_requires_completed_nonempty_response(self):
        with self.assertRaises(ValueError):
            render_briefing({'status': 'incomplete', 'output': []})
        with self.assertRaises(ValueError):
            render_briefing({'status': 'completed', 'output': []})

    def test_citation_annotation_becomes_a_source_link(self):
        response = {'status': 'completed', 'output': [{'type': 'message', 'content': [{'type': 'output_text', 'text': 'A release.', 'annotations': [{'type': 'url_citation', 'url': 'https://example.com/release', 'end_index': 10}]}]}]}
        self.assertIn('[Source](<https://example.com/release>)', render_briefing(response))


if __name__ == '__main__':
    unittest.main()
