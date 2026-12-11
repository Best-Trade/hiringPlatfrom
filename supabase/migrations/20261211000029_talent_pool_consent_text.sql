-- The text a candidate agrees to when they let one company keep their data in its talent pool.
-- Draft wording, to be confirmed by the legal review (docs/product/source/LEGAL-CHECKLIST.md). A change of wording is a
-- new version row; earlier consents keep pointing at the text that was agreed.
INSERT INTO app.consent_texts(purpose, version, body_ar, published_at)
VALUES ('company_talent_pool', 'draft-1',
        'أوافق إن الشركة دي تحتفظ بملفي في بنك المواهب بتاعها لمدة 12 شهر، وترجعلي في وظايف جاية. بياناتي ما بتتشاركش مع أي شركة تانية، وأقدر أسحب الموافقة في أي وقت وساعتها بتتمسح من البنك فورًا.',
        now())
ON CONFLICT DO NOTHING;
