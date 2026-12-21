-- Run as the migration owner on a disposable database after all migrations.
begin;

do $$
declare
    example record;
    actual text;
begin
    for example in
        select * from (values
            ('Google LLC', 'google'),
            ('Google, Inc.', 'google'),
            ('GOOGLE', 'google'),
            ('Microsoft Corporation', 'microsoft'),
            ('Microsoft Corp.', 'microsoft'),
            ('  Google L.L.C.  ', 'google'),
            ('Google Incorporated', 'google'),
            ('Google Company', 'google'),
            ('Google Co., Ltd.', 'google'),
            ('Google Limited', 'google'),
            ('Google PLC', 'google'),
            ('Google GmbH', 'google'),
            ('ＡＣＭＥ，ＩＮＣ．', 'acme'),
            ('École—Bleue, S.A.', 'école bleue s a'),
            (E'\tA.B   Research\nLab  LLC', 'a b research lab'),
            ('Co Design LLC', 'co design'),
            ('LLC Business', 'llc business'),
            ('Costco', 'costco'),
            ('Alphabet', 'alphabet'),
            ('Google Cloud', 'google cloud'),
            ('...    ', ''),
            ('LLC', '')
        ) as cases(input, expected)
    loop
        actual := private.normalize_company_name(example.input);
        if actual is distinct from example.expected then
            raise exception 'Company % normalized to %, expected %',
                example.input, actual, example.expected;
        end if;
    end loop;
end;
$$;

rollback;
