-- Cache the full validated org.awesomeunreal.profile JSON in D1 alongside indexed filter fields.
ALTER TABLE profiles ADD COLUMN profile_json TEXT;
