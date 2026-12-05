begin;

alter table propit_ops.role_permissions drop constraint role_permissions_permission_check;
alter table propit_ops.role_permissions add check (permission in (
  'listings.read','listings.review','sources.read','audit.read','catalog.read','catalog.write','catalog.review','catalog.publish',
  'media.read','media.write','media.review','media.publish','documents.read'));
insert into propit_ops.role_permissions(role,permission) values
  ('operations_administrator','media.read'),('operations_administrator','media.write'),
  ('operations_administrator','media.review'),('operations_administrator','media.publish'),('operations_administrator','documents.read'),
  ('property_manager','media.read'),('property_manager','media.write'),
  ('verification_officer','media.read'),('verification_officer','media.review'),('verification_officer','documents.read')
on conflict do nothing;
insert into propit_ops.role_permissions(role,permission)
  select 'super_administrator',permission from propit_ops.role_permissions where role='operations_administrator'
on conflict do nothing;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values
  ('propit-media-incoming','propit-media-incoming',false,20971520,
    array['image/jpeg','image/png','image/webp','image/avif','application/pdf','video/mp4']),
  ('propit-public-media','propit-public-media',true,20971520,
    array['image/webp','video/mp4']),
  ('propit-private-documents','propit-private-documents',false,20971520,
    array['application/pdf'])
on conflict(id) do update set public=excluded.public,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;

create table propit_ops.media_assets (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid references propit_ops.organizations(id),
  category text not null check(category in ('property_photo','project_photo','developer_logo','developer_cover','architectural_render','master_plan','floor_plan','brochure','property_video','construction_photo','locality_photo','verification_document','business_document','supporting_document')),
  classification text not null check(classification in ('photograph','developer_render','conceptual_illustration','document','video')),
  original_filename text not null check(length(original_filename) between 1 and 255),
  mime_type text not null check(mime_type in ('image/jpeg','image/png','image/webp','image/avif','application/pdf','video/mp4')),
  byte_size bigint not null check(byte_size between 1 and 20971520),
  checksum text not null check(checksum ~ '^[a-f0-9]{64}$'),
  width integer check(width between 1 and 50000),
  height integer check(height between 1 and 50000),
  caption text not null default '' check(length(caption)<=240),
  alt_text text not null default '' check(length(alt_text)<=500),
  source_reference text not null default '' check(length(source_reference)<=1000),
  usage_rights text not null default '' check(length(usage_rights)<=1000),
  uploaded_by uuid not null,
  current_version integer not null default 1 check(current_version>0),
  processing_status text not null check(processing_status in ('ready','failed')),
  review_status text not null default 'pending_review' check(review_status in ('pending_review','changes_requested','approved','rejected','archived')),
  publication_status text not null default 'private' check(publication_status in ('private','published','archived')),
  duplicate_of uuid references propit_ops.media_assets(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index media_assets_status_created on propit_ops.media_assets(review_status,created_at desc) where archived_at is null;
create index media_assets_org_created on propit_ops.media_assets(organization_id,created_at desc);
create index media_assets_checksum on propit_ops.media_assets(checksum);

create table propit_ops.media_versions (
  id uuid primary key default gen_random_uuid(), asset_id uuid not null references propit_ops.media_assets(id),
  version integer not null check(version>0), bucket_id text not null check(bucket_id in ('propit-media-incoming','propit-private-documents')),
  object_path text not null unique, mime_type text not null, byte_size bigint not null check(byte_size>0),
  checksum text not null check(checksum ~ '^[a-f0-9]{64}$'), uploaded_by uuid not null, created_at timestamptz not null default now(),
  unique(asset_id,version)
);
create table propit_ops.media_variants (
  id uuid primary key default gen_random_uuid(), media_version_id uuid not null references propit_ops.media_versions(id),
  role text not null check(role in ('thumbnail','card','gallery','video_poster')),
  bucket_id text not null check(bucket_id in ('propit-media-incoming','propit-public-media')),
  object_path text not null unique, public_path text unique, public_url text,
  mime_type text not null, width integer, height integer, byte_size bigint not null check(byte_size>0),
  checksum text not null check(checksum ~ '^[a-f0-9]{64}$'), created_at timestamptz not null default now(),
  unique(media_version_id,role), check((public_path is null)=(public_url is null))
);
create table propit_ops.media_collections (
  id uuid primary key default gen_random_uuid(), organization_id uuid references propit_ops.organizations(id),
  name text not null check(length(btrim(name)) between 2 and 160), description text not null default '' check(length(description)<=1000),
  created_by uuid not null, created_at timestamptz not null default now(), archived_at timestamptz
);
create table propit_ops.media_links (
  id uuid primary key default gen_random_uuid(), asset_id uuid not null references propit_ops.media_assets(id),
  target_type text not null check(target_type in ('property','project','developer')),
  target_id uuid not null, role text not null check(role in ('cover','gallery','floor_plan','brochure','logo','construction','other')),
  display_order integer not null default 0 check(display_order between 0 and 500), created_by uuid not null,
  created_at timestamptz not null default now(), unique(asset_id,target_type,target_id,role)
);
create index media_links_target_order on propit_ops.media_links(target_type,target_id,display_order,id);
create table propit_ops.media_reviews (
  id bigint generated always as identity primary key, asset_id uuid not null references propit_ops.media_assets(id),
  version integer not null, reviewer_id uuid not null, decision text not null check(decision in ('pending','approved','changes_requested','rejected','archived')),
  reason text not null default '' check(length(reason)<=1000), created_at timestamptz not null default now()
);
create table propit_ops.upload_sessions (
  id uuid primary key default gen_random_uuid(), organization_id uuid references propit_ops.organizations(id),
  created_by uuid not null, category text not null, classification text not null, original_filename text not null,
  expected_mime text not null, expected_size bigint not null check(expected_size between 1 and 20971520),
  bucket_id text not null check(bucket_id in ('propit-media-incoming','propit-private-documents')),
  object_path text not null unique, target_type text, target_id uuid, link_role text, display_order integer not null default 0,
  caption text not null default '', alt_text text not null default '', source_reference text not null default '', usage_rights text not null default '',
  status text not null default 'authorized' check(status in ('authorized','completed','failed','expired')),
  expires_at timestamptz not null, created_at timestamptz not null default now()
);
create table propit_ops.media_processing_jobs (
  id bigint generated always as identity primary key, asset_id uuid not null references propit_ops.media_assets(id),
  version integer not null, status text not null check(status in ('succeeded','failed')), details text not null default '' check(length(details)<=500),
  created_at timestamptz not null default now()
);
create table propit_ops.document_records (
  id uuid primary key default gen_random_uuid(), asset_id uuid not null unique references propit_ops.media_assets(id),
  classification text not null check(classification in ('verification_document','business_document','supporting_document')),
  assigned_reviewer uuid, expiry_date date, internal_notes text not null default '' check(length(internal_notes)<=4000),
  authenticity text not null default 'not_assessed' check(authenticity in ('not_assessed','under_review','reviewed')),
  created_at timestamptz not null default now()
);
create table propit_ops.document_versions (
  id bigint generated always as identity primary key, document_id uuid not null references propit_ops.document_records(id),
  media_version_id uuid not null references propit_ops.media_versions(id), created_at timestamptz not null default now(), unique(document_id,media_version_id)
);
create table propit_ops.document_access_events (
  id bigint generated always as identity primary key, document_id uuid not null references propit_ops.document_records(id),
  actor_id uuid not null, action text not null check(action in ('preview','download')), created_at timestamptz not null default now()
);

alter table propit_ops.media_assets enable row level security;
alter table propit_ops.media_versions enable row level security;
alter table propit_ops.media_variants enable row level security;
alter table propit_ops.media_collections enable row level security;
alter table propit_ops.media_links enable row level security;
alter table propit_ops.media_reviews enable row level security;
alter table propit_ops.upload_sessions enable row level security;
alter table propit_ops.media_processing_jobs enable row level security;
alter table propit_ops.document_records enable row level security;
alter table propit_ops.document_versions enable row level security;
alter table propit_ops.document_access_events enable row level security;
revoke all on propit_ops.media_assets,propit_ops.media_versions,propit_ops.media_variants,propit_ops.media_collections,
  propit_ops.media_links,propit_ops.media_reviews,propit_ops.upload_sessions,propit_ops.media_processing_jobs,
  propit_ops.document_records,propit_ops.document_versions,propit_ops.document_access_events from public,anon,authenticated,service_role;

create function propit_ops.media_can_access(asset_org uuid, actor uuid, role_name text)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from propit_ops.staff_assignments s where s.user_id=actor and s.suspended_at is null
    and (s.role in ('operations_administrator','super_administrator')
      or role_name='verification_officer'
      or (asset_org is null and role_name='property_manager')
      or exists(select 1 from propit_ops.organization_members m where m.user_id=actor and m.organization_id=asset_org and m.suspended_at is null)))
$$;

create function propit_ops.media_workspace(workspace text, filters jsonb)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor uuid := propit_ops.require_permission(case when workspace='documents' then 'documents.read' else 'media.read' end);
declare offset_rows integer := coalesce((filters->>'page')::integer,0)*24;
declare search_text text := nullif(btrim(filters->>'q'),'');
begin
  if workspace not in ('media','documents') or offset_rows not between 0 and 100000 then raise invalid_parameter_value; end if;
  return jsonb_build_object(
    'records',coalesce((select jsonb_agg(to_jsonb(row_data) order by row_data.created_at desc,row_data.id) from (
      select a.id,a.organization_id,a.category,a.classification,a.original_filename,a.mime_type,a.byte_size,a.width,a.height,
        a.caption,a.alt_text,a.source_reference,a.usage_rights,a.uploaded_by,a.current_version,a.processing_status,
        a.review_status,a.publication_status,a.checksum,a.duplicate_of,a.created_at,a.archived_at,
        coalesce((select jsonb_agg(jsonb_build_object('role',v.role,'url',v.public_url,'width',v.width,'height',v.height,'mime_type',v.mime_type) order by v.role)
          from propit_ops.media_versions mv join propit_ops.media_variants v on v.media_version_id=mv.id
          where mv.asset_id=a.id and mv.version=a.current_version and v.public_url is not null),'[]') as variants,
        (select l.target_type from propit_ops.media_links l where l.asset_id=a.id order by l.created_at desc limit 1) as linked_type,
        (select l.target_id from propit_ops.media_links l where l.asset_id=a.id order by l.created_at desc limit 1) as linked_id,
        (select r.reason from propit_ops.media_reviews r where r.asset_id=a.id order by r.id desc limit 1) as latest_reason
      from propit_ops.media_assets a
      where propit_ops.media_can_access(a.organization_id,actor,(select role from propit_ops.staff_assignments where user_id=actor))
        and (workspace='documents' or a.category not in ('verification_document','business_document','supporting_document'))
        and (workspace='media' or a.category in ('verification_document','business_document','supporting_document'))
        and (workspace='media' or exists(select 1 from propit_ops.document_records d where d.asset_id=a.id))
        and (nullif(filters->>'category','') is null or a.category=filters->>'category')
        and (nullif(filters->>'mimeType','') is null or a.mime_type=filters->>'mimeType')
        and (nullif(filters->>'status','') is null or a.review_status=filters->>'status')
        and (nullif(filters->>'project','') is null or exists(select 1 from propit_ops.media_links l join propit_ops.projects p on l.target_type='project' and p.id=l.target_id where l.asset_id=a.id and p.id=(filters->>'project')::uuid))
        and (nullif(filters->>'developer','') is null or exists(select 1 from propit_ops.media_links l join propit_ops.projects p on l.target_type='project' and p.id=l.target_id where l.asset_id=a.id and p.developer_id=(filters->>'developer')::uuid)
          or exists(select 1 from propit_ops.media_links l where l.asset_id=a.id and l.target_type='developer' and l.target_id=(filters->>'developer')::uuid))
        and (nullif(filters->>'property','') is null or exists(select 1 from propit_ops.media_links l where l.asset_id=a.id and l.target_type='property' and l.target_id=(filters->>'property')::uuid))
        and (nullif(filters->>'from','') is null or a.created_at >= (filters->>'from')::date)
        and (nullif(filters->>'to','') is null or a.created_at < ((filters->>'to')::date + interval '1 day'))
        and (search_text is null or a.original_filename ilike '%'||search_text||'%' or a.caption ilike '%'||search_text||'%' or a.alt_text ilike '%'||search_text||'%')
      order by a.created_at desc,a.id limit 25 offset offset_rows
    ) row_data),'[]'),
    'stats',jsonb_build_object(
      'total',count(*) filter(where a.archived_at is null),
      'approved',count(*) filter(where a.review_status='approved' and a.archived_at is null),
      'published',count(*) filter(where a.publication_status='published' and a.archived_at is null),
      'pending',count(*) filter(where a.review_status='pending_review' and a.archived_at is null),
      'failed',count(*) filter(where a.processing_status='failed' and a.archived_at is null),
      'archived',count(*) filter(where a.archived_at is not null),
      'storage_bytes',coalesce(sum(a.byte_size + coalesce((select sum(v.byte_size) from propit_ops.media_versions mv
        join propit_ops.media_variants v on v.media_version_id=mv.id where mv.asset_id=a.id),0)) filter(where a.archived_at is null),0),
      'duplicates',count(*) filter(where a.duplicate_of is not null and a.archived_at is null),
      'missing_captions',count(*) filter(where a.caption='' and a.archived_at is null),
      'missing_alt',count(*) filter(where a.alt_text='' and a.classification not in ('document','video') and a.archived_at is null),
      'unused',count(*) filter(where not exists(select 1 from propit_ops.media_links l where l.asset_id=a.id) and a.archived_at is null)
    )
  )
  from propit_ops.media_assets a
  where propit_ops.media_can_access(a.organization_id,actor,(select role from propit_ops.staff_assignments where user_id=actor))
    and (workspace='documents' or a.category not in ('verification_document','business_document','supporting_document'))
    and (workspace='media' or a.category in ('verification_document','business_document','supporting_document'));
end;
$$;

create function propit_ops.media_options()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor uuid := propit_ops.require_permission('media.read');
begin
 return jsonb_build_object(
  'properties',coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'title',r.title) order by r.title) from propit_ops.properties r join propit_ops.projects p on p.id=r.project_id
    where r.status in ('draft','published') and propit_ops.media_can_access((select o.id from propit_ops.organizations o where o.developer_id=p.developer_id),actor,(select role from propit_ops.staff_assignments where user_id=actor))),'[]'),
  'projects',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'name',p.name) order by p.name) from propit_ops.projects p
    where p.status='approved' and propit_ops.media_can_access((select o.id from propit_ops.organizations o where o.developer_id=p.developer_id),actor,(select role from propit_ops.staff_assignments where user_id=actor))),'[]'),
  'developers',coalesce((select jsonb_agg(jsonb_build_object('id',d.id,'name',d.name) order by d.name) from propit_ops.developers d
    where d.status='approved' and propit_ops.media_can_access((select o.id from propit_ops.organizations o where o.developer_id=d.id),actor,(select role from propit_ops.staff_assignments where user_id=actor))),'[]'));
end;
$$;

create function propit_ops.media_upload_start(fields jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid := propit_ops.require_permission('media.write');
declare category_name text := fields->>'category';
declare class_name text := fields->>'classification';
declare target_kind text := nullif(fields->>'targetType','');
declare target_key uuid := nullif(fields->>'targetId','')::uuid;
declare org uuid;
declare bucket_name text;
declare session_key uuid := gen_random_uuid();
declare storage_path text;
declare file_type text := fields->>'mimeType';
declare file_bytes bigint := (fields->>'size')::bigint;
declare private_doc boolean;
begin
  if category_name not in ('property_photo','project_photo','developer_logo','developer_cover','architectural_render','master_plan','floor_plan','brochure','property_video','construction_photo','locality_photo','verification_document','business_document','supporting_document')
    or class_name not in ('photograph','developer_render','conceptual_illustration','document','video')
    or file_bytes not between 1 and 20971520 or length(fields->>'filename') not between 1 and 255 then raise invalid_parameter_value; end if;
  private_doc := category_name in ('verification_document','business_document','supporting_document');
  if (private_doc and (file_type<>'application/pdf' or class_name<>'document'))
    or (not private_doc and file_type not in ('image/jpeg','image/png','image/webp','image/avif','video/mp4','application/pdf'))
    or (file_type='application/pdf' and (class_name<>'document' or (not private_doc and category_name not in ('floor_plan','master_plan','brochure'))))
    or (category_name='property_video' and file_type<>'video/mp4')
    or (file_type='video/mp4' and (class_name<>'video' or category_name<>'property_video'))
    or (file_type like 'image/%' and class_name not in ('photograph','developer_render','conceptual_illustration')) then raise invalid_parameter_value; end if;
  if private_doc then perform propit_ops.require_permission('documents.read'); end if;
  if target_kind is not null and (target_kind not in ('property','project','developer') or target_key is null) then raise invalid_parameter_value; end if;
  if target_kind='property' then
    select o.id into org from propit_ops.properties r join propit_ops.projects p on p.id=r.project_id
      join propit_ops.organizations o on o.developer_id=p.developer_id where r.id=target_key;
    if not found then raise foreign_key_violation; end if;
  elsif target_kind='project' then
    select o.id into org from propit_ops.projects p join propit_ops.organizations o on o.developer_id=p.developer_id where p.id=target_key and p.status='approved';
    if not found then raise foreign_key_violation; end if;
  elsif target_kind='developer' then
    select o.id into org from propit_ops.organizations o join propit_ops.developers d on d.id=o.developer_id where d.id=target_key and d.status='approved';
    if not found then raise foreign_key_violation; end if;
  end if;
  if org is not null and not propit_ops.media_can_access(org,actor,(select role from propit_ops.staff_assignments where user_id=actor)) then raise insufficient_privilege; end if;
  if private_doc and target_kind is null then raise invalid_parameter_value; end if;
  if (select count(*) from propit_ops.upload_sessions where created_by=actor and created_at>now()-interval '1 hour' and status='authorized')>=100 then raise too_many_connections; end if;
  bucket_name := case when private_doc or file_type='application/pdf' then 'propit-private-documents' else 'propit-media-incoming' end;
  storage_path := case when private_doc then 'documents/' else 'incoming/' end||actor::text||'/'||session_key::text||'/original';
  insert into propit_ops.upload_sessions(id,organization_id,created_by,category,classification,original_filename,expected_mime,expected_size,
    bucket_id,object_path,target_type,target_id,link_role,display_order,caption,alt_text,source_reference,usage_rights,expires_at)
  values(session_key,org,actor,category_name,class_name,btrim(fields->>'filename'),file_type,file_bytes,bucket_name,storage_path,
    target_kind,target_key,coalesce(fields->>'role','gallery'),coalesce((fields->>'order')::integer,0),
    coalesce(btrim(fields->>'caption'),''),coalesce(btrim(fields->>'altText'),''),coalesce(btrim(fields->>'sourceReference'),''),
    coalesce(btrim(fields->>'usageRights'),''),now()+interval '15 minutes');
  return jsonb_build_object('id',session_key,'bucket',bucket_name,'path',storage_path,'expires_at',now()+interval '15 minutes');
end;
$$;

create function propit_ops.media_upload_complete(session_key uuid, actor uuid, verified jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare upload propit_ops.upload_sessions;
declare asset_key uuid := gen_random_uuid();
declare version_key uuid := gen_random_uuid();
declare duplicate_key uuid;
declare variant jsonb;
begin
  select * into strict upload from propit_ops.upload_sessions where id=session_key for update;
  if upload.created_by<>actor or upload.status<>'authorized' or upload.expires_at<=now()
    or (verified->>'mimeType') is distinct from upload.expected_mime
    or (verified->>'byteSize')::bigint is distinct from upload.expected_size
    or (verified->>'checksum') !~ '^[a-f0-9]{64}$' then raise insufficient_privilege; end if;
  if (upload.expected_mime like 'image/%') and ((verified->>'width')::integer not between 1 and 50000 or (verified->>'height')::integer not between 1 and 50000) then raise invalid_parameter_value; end if;
  select a.id into duplicate_key from propit_ops.media_assets a where a.organization_id is not distinct from upload.organization_id
    and a.checksum=verified->>'checksum' and a.archived_at is null limit 1;
  insert into propit_ops.media_assets(id,organization_id,category,classification,original_filename,mime_type,byte_size,checksum,width,height,
    caption,alt_text,source_reference,usage_rights,uploaded_by,processing_status,review_status,duplicate_of)
  values(asset_key,upload.organization_id,upload.category,upload.classification,upload.original_filename,upload.expected_mime,upload.expected_size,
    verified->>'checksum',nullif(verified->>'width','')::integer,nullif(verified->>'height','')::integer,upload.caption,upload.alt_text,
    upload.source_reference,upload.usage_rights,actor,'ready','pending_review',duplicate_key);
  insert into propit_ops.media_versions(id,asset_id,version,bucket_id,object_path,mime_type,byte_size,checksum,uploaded_by)
  values(version_key,asset_key,1,upload.bucket_id,upload.object_path,upload.expected_mime,upload.expected_size,verified->>'checksum',actor);
  for variant in select value from jsonb_array_elements(coalesce(verified->'variants','[]')) loop
    if upload.bucket_id<>'propit-media-incoming' or variant->>'bucket'<>upload.bucket_id
      or (variant->>'path') not like 'variants/'||session_key::text||'/%'
      or variant->>'role' not in ('thumbnail','card','gallery','video_poster') then raise invalid_parameter_value; end if;
    insert into propit_ops.media_variants(media_version_id,role,bucket_id,object_path,mime_type,width,height,byte_size,checksum)
    values(version_key,variant->>'role',upload.bucket_id,variant->>'path',variant->>'mimeType',
      nullif(variant->>'width','')::integer,nullif(variant->>'height','')::integer,(variant->>'byteSize')::bigint,variant->>'checksum');
  end loop;
  if upload.category in ('verification_document','business_document','supporting_document') then
    insert into propit_ops.document_records(asset_id,classification) values(asset_key,upload.category);
    insert into propit_ops.document_versions(document_id,media_version_id) select id,version_key from propit_ops.document_records where asset_id=asset_key;
  end if;
  if upload.target_type is not null then
    insert into propit_ops.media_links(asset_id,target_type,target_id,role,display_order,created_by)
    values(asset_key,upload.target_type,upload.target_id,upload.link_role,upload.display_order,actor);
  end if;
  insert into propit_ops.media_processing_jobs(asset_id,version,status) values(asset_key,1,'succeeded');
  insert into propit_ops.media_reviews(asset_id,version,reviewer_id,decision,reason) values(asset_key,1,actor,'pending','Uploaded; awaiting independent review.');
  update propit_ops.upload_sessions set status='completed' where id=session_key;
  return asset_key;
end;
$$;

create function propit_ops.media_upload_failed(session_key uuid,actor uuid)
returns void language plpgsql security definer set search_path='' as $$
begin update propit_ops.upload_sessions set status='failed' where id=session_key and created_by=actor and status='authorized'; end;
$$;

create function propit_ops.media_review(asset_key uuid,operation text,expected_version integer,reason_text text)
returns void language plpgsql security definer set search_path='' as $$
declare actor uuid := propit_ops.require_permission('media.review');
declare asset propit_ops.media_assets;
begin
  select * into strict asset from propit_ops.media_assets where id=asset_key for update;
  if asset.current_version<>expected_version or asset.review_status<>'pending_review' or asset.uploaded_by=actor then raise insufficient_privilege; end if;
  if operation not in ('approve','request_changes','reject') or (operation in ('request_changes','reject') and length(btrim(reason_text))<4) then raise invalid_parameter_value; end if;
  update propit_ops.media_assets set review_status=case operation when 'approve' then 'approved' when 'request_changes' then 'changes_requested' else 'rejected' end, updated_at=now() where id=asset_key;
  insert into propit_ops.media_reviews(asset_id,version,reviewer_id,decision,reason) values(asset_key,expected_version,actor,
    case operation when 'approve' then 'approved' when 'request_changes' then 'changes_requested' else 'rejected' end,coalesce(reason_text,''));
end;
$$;

create function propit_ops.media_link(asset_key uuid,target_kind text,target_key uuid,link_role text,display_position integer)
returns void language plpgsql security definer set search_path='' as $$
declare actor uuid := propit_ops.require_permission('media.write');
declare org uuid;
declare asset propit_ops.media_assets;
begin
  select * into strict asset from propit_ops.media_assets where id=asset_key and archived_at is null;
  if asset.review_status not in ('approved','changes_requested') or asset.category in ('verification_document','business_document','supporting_document') then raise insufficient_privilege; end if;
  if target_kind='property' then select o.id into org from propit_ops.properties r join propit_ops.projects p on p.id=r.project_id left join propit_ops.organizations o on o.developer_id=p.developer_id where r.id=target_key;
  elsif target_kind='project' then select o.id into org from propit_ops.projects p left join propit_ops.organizations o on o.developer_id=p.developer_id where p.id=target_key;
  elsif target_kind='developer' then select o.id into org from propit_ops.organizations o where o.developer_id=target_key;
  else raise invalid_parameter_value; end if;
  if not found then raise foreign_key_violation; end if;
  if asset.organization_id is distinct from org then raise insufficient_privilege; end if;
  if org is not null and not propit_ops.media_can_access(org,actor,(select role from propit_ops.staff_assignments where user_id=actor)) then raise insufficient_privilege; end if;
  if link_role not in ('cover','gallery','floor_plan','brochure','logo','construction','other') or display_position not between 0 and 500 then raise invalid_parameter_value; end if;
  insert into propit_ops.media_links(asset_id,target_type,target_id,role,display_order,created_by)
    values(asset_key,target_kind,target_key,link_role,display_position,actor)
    on conflict(asset_id,target_type,target_id,role) do update set display_order=excluded.display_order,created_by=actor;
end;
$$;

create function propit_ops.media_asset_location(asset_key uuid,actor uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare asset propit_ops.media_assets;
declare role_name text;
declare version_row propit_ops.media_versions;
begin
  select role into role_name from propit_ops.staff_assignments where user_id=actor and suspended_at is null;
  select * into strict asset from propit_ops.media_assets where id=asset_key;
  if asset.category in ('verification_document','business_document','supporting_document') then
    perform propit_ops.require_permission('documents.read');
    if not propit_ops.media_can_access(asset.organization_id,actor,role_name) then raise insufficient_privilege; end if;
    insert into propit_ops.document_access_events(document_id,actor_id,action)
      select id,actor,'preview' from propit_ops.document_records where asset_id=asset_key;
  else
    perform propit_ops.require_permission('media.read');
    if not propit_ops.media_can_access(asset.organization_id,actor,role_name) then raise insufficient_privilege; end if;
  end if;
  if asset.archived_at is not null then raise no_data_found; end if;
  select * into strict version_row from propit_ops.media_versions where asset_id=asset_key and version=asset.current_version;
  return jsonb_build_object('bucket',version_row.bucket_id,'path',version_row.object_path,'mimeType',version_row.mime_type,'public',asset.publication_status='published');
end;
$$;

create function propit_ops.media_publish_prepare(asset_key uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor uuid := propit_ops.require_permission('media.publish');
declare asset propit_ops.media_assets;
begin
 select * into strict asset from propit_ops.media_assets where id=asset_key;
 if asset.review_status<>'approved' or asset.publication_status<>'private' or asset.archived_at is not null
   or asset.category in ('verification_document','business_document','supporting_document') then raise insufficient_privilege; end if;
 if not exists(select 1 from propit_ops.media_variants v join propit_ops.media_versions mv on mv.id=v.media_version_id
   where mv.asset_id=asset.id and mv.version=asset.current_version) then raise check_violation using message='This asset has no publishable media variants.'; end if;
 return jsonb_build_object('asset_id',asset.id,'version',asset.current_version,'variants',coalesce((select jsonb_agg(jsonb_build_object('role',v.role,'path',v.object_path,'mimeType',v.mime_type,'width',v.width,'height',v.height,'byteSize',v.byte_size))
   from propit_ops.media_versions mv join propit_ops.media_variants v on v.media_version_id=mv.id where mv.asset_id=asset.id and mv.version=asset.current_version),'[]'));
end;
$$;

create function propit_ops.publish_media_catalog(asset_key uuid, actor uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
  -- Property links are consumed only by the property revision publisher below.
  -- Approved project and developer records have no separate property-style revision snapshot.
  declare snapshot jsonb;
  declare next_snapshot jsonb;
  declare snapshot_id uuid;
  declare item record;
  declare projection jsonb;
  declare projects_json jsonb;
  declare developers_json jsonb;
  begin
    select payload,id into strict snapshot,snapshot_id from public.catalog_snapshots where city_slug='hyderabad' and published for update;
    next_snapshot:=snapshot;
    for item in select l.target_type,l.target_id,l.role,a.category,a.caption,a.alt_text,a.mime_type,v.public_url,v.width,v.height,a.id asset_id
      from propit_ops.media_links l join propit_ops.media_assets a on a.id=l.asset_id
      join propit_ops.media_versions mv on mv.asset_id=a.id and mv.version=a.current_version
      join propit_ops.media_variants v on v.media_version_id=mv.id and v.role='gallery'
      where l.asset_id=asset_key and a.review_status='approved' and a.publication_status='published' and a.mime_type like 'image/%'
        and l.target_type in ('project','developer')
    loop
      if item.target_type='project' and exists(select 1 from propit_ops.projects p where p.id=item.target_id and p.status='approved') then
        select jsonb_agg(case when exists(select 1 from propit_ops.projects p join propit_ops.developers d on d.id=p.developer_id
            cross join lateral jsonb_array_elements(next_snapshot->'developers') developer_row
            where p.id=item.target_id and lower(public_row->>'name')=lower(p.name)
              and public_row->>'developerId'=developer_row->>'id' and lower(developer_row->>'name')=lower(d.name)) then
          case when item.role='cover' then jsonb_set(jsonb_set(public_row,'{heroImage}',to_jsonb(item.public_url),true),'{gallery}',
            case when coalesce(public_row->'gallery','[]') @> jsonb_build_array(item.public_url) then coalesce(public_row->'gallery','[]') else coalesce(public_row->'gallery','[]')||to_jsonb(item.public_url) end,true)
          else jsonb_set(public_row,'{gallery}',case when coalesce(public_row->'gallery','[]') @> jsonb_build_array(item.public_url)
            then coalesce(public_row->'gallery','[]') else coalesce(public_row->'gallery','[]')||to_jsonb(item.public_url) end,true) end
          else public_row end order by ordinality) into projects_json
        from jsonb_array_elements(next_snapshot->'projects') with ordinality x(public_row,ordinality);
        if projects_json is not null then next_snapshot:=jsonb_set(next_snapshot,'{projects}',projects_json,true); end if;
      elsif item.target_type='developer' and item.category='developer_logo' and exists(select 1 from propit_ops.developers d where d.id=item.target_id and d.status='approved') then
        select jsonb_agg(case when exists(select 1 from propit_ops.developers d where d.id=item.target_id and lower(public_row->>'name')=lower(d.name))
          then jsonb_set(public_row,'{logoUrl}',to_jsonb(item.public_url),true) else public_row end order by ordinality)
          into developers_json from jsonb_array_elements(next_snapshot->'developers') with ordinality x(public_row,ordinality)
          ;
        if developers_json is not null then next_snapshot:=jsonb_set(next_snapshot,'{developers}',developers_json,true); end if;
      end if;
    end loop;
    if next_snapshot is distinct from snapshot then
      insert into public.catalog_snapshots(city_slug,payload,source_name,approved_by)
        values('hyderabad',next_snapshot,'PropIT approved project media',actor) returning id into snapshot_id;
      perform public.publish_catalog(snapshot_id);
    end if;
  end;
end;
$$;

create or replace function propit_ops.replace_public_property(record propit_ops.properties, withdraw boolean, actor uuid)
returns void language plpgsql security invoker set search_path = '' as $$
declare snapshot jsonb; next_id uuid; public_project jsonb; projection jsonb; listings jsonb;
  public_id text := 'propit-' || record.id; unit_floor integer; approved_images jsonb;
begin
  perform pg_advisory_xact_lock(hashtext('propit-catalog-publish'));
  select payload into strict snapshot from public.catalog_snapshots where city_slug='hyderabad' and published;
  if jsonb_typeof(snapshot->'properties') is distinct from 'array' then raise invalid_parameter_value; end if;
  select coalesce(jsonb_agg(p order by ordinal),'[]') into listings
    from jsonb_array_elements(snapshot->'properties') with ordinality as entries(p,ordinal) where p->>'id' is distinct from public_id;
  if withdraw and listings=snapshot->'properties' then return; end if;
  if not withdraw then
    select p into strict public_project from propit_ops.projects j join propit_ops.developers d on d.id=j.developer_id
      cross join lateral jsonb_array_elements(snapshot->'projects') p cross join lateral jsonb_array_elements(snapshot->'developers') b
      where j.id=record.project_id and j.status='approved' and d.status='approved' and lower(p->>'name')=lower(j.name)
        and lower(b->>'name')=lower(d.name) and b->>'id'=p->>'developerId';
    if jsonb_array_length(listings)>=20000 then raise check_violation; end if;
    select f.floor_number into unit_floor from propit_ops.project_units u join propit_ops.project_floors f on f.id=u.floor_id where u.id=record.unit_id;
    select coalesce(jsonb_agg(jsonb_build_object('url',v.public_url,'roomTag',a.category,'caption',a.caption,'alt',a.alt_text,
      'width',v.width,'height',v.height,'classification',a.classification,'assetId',a.id,'version',a.current_version)
      order by l.display_order,l.created_at),'[]') into approved_images
    from propit_ops.media_links l join propit_ops.media_assets a on a.id=l.asset_id and a.review_status='approved' and a.publication_status='published' and a.archived_at is null
    join propit_ops.media_versions mv on mv.asset_id=a.id and mv.version=a.current_version
    join propit_ops.media_variants v on v.media_version_id=mv.id and v.role='gallery' and v.public_url is not null
    where l.target_type='property' and l.target_id=record.id and a.mime_type like 'image/%';
    if jsonb_array_length(approved_images)=0 then approved_images:=jsonb_build_array(jsonb_build_object('url',record.image_url,'roomTag','Property'));
    else approved_images:=approved_images||jsonb_build_array(jsonb_build_object('url',record.image_url,'roomTag','Property')); end if;
    projection:=jsonb_build_object('id',public_id,'slug',public_id,'projectId',public_project->>'id','localityId',public_project->>'localityId',
      'listingType',record.listing_type,'propertyType',record.property_type,'location',jsonb_build_object('lat',record.latitude,'lng',record.longitude),
      'title',record.title,'address',record.address,'description',record.description,'price',record.price,'pricePerSqft',round(record.price/record.area,2),
      'rentMonthly',case when record.listing_type='rent' then record.price end,'deposit',null,'maintenanceMonthly',0,'carpetAreaSqft',record.area,
      'builtupAreaSqft',0,'bedrooms',record.bedrooms,'bathrooms',record.bathrooms,'balconies',0,'parking',0,'floor',coalesce(unit_floor,0),
      'totalFloors',coalesce((public_project->>'floors')::integer,0),'facing','','furnishing','unfurnished','ageYears',0,'possession',record.possession,
      'availabilityDate',record.available_on::text,'amenities',to_jsonb(record.amenities),'images',approved_images,'isVerified',false,'reraNumber',null,
      'dataQuality','listed','viewCount',0,'createdAt',to_char(record.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
    if exists(select 1 from jsonb_array_elements(listings) p where p->>'slug'=public_id) then raise unique_violation; end if;
    listings:=listings||jsonb_build_array(projection);
  end if;
  insert into public.catalog_snapshots(city_slug,payload,source_name,approved_by)
    values('hyderabad',jsonb_set(snapshot,'{properties}',listings),'PropIT staff publication with approved media',actor) returning id into next_id;
  perform public.publish_catalog(next_id);
end;
$$;

create function propit_ops.media_publish_complete(asset_key uuid,actor uuid,public_variants jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare asset propit_ops.media_assets;
declare row_data record;
declare public_item jsonb;
begin
 if not exists(select 1 from propit_ops.staff_assignments s join propit_ops.role_permissions rp on rp.role=s.role
   where s.user_id=actor and s.suspended_at is null and rp.permission='media.publish') then raise insufficient_privilege; end if;
 select * into strict asset from propit_ops.media_assets where id=asset_key for update;
 if asset.review_status<>'approved' or asset.publication_status<>'private' or asset.archived_at is not null
   or asset.category in ('verification_document','business_document','supporting_document') then raise insufficient_privilege; end if;
 for row_data in select v.* from propit_ops.media_versions mv join propit_ops.media_variants v on v.media_version_id=mv.id
   where mv.asset_id=asset_key and mv.version=asset.current_version loop
   select value into strict public_item from jsonb_array_elements(public_variants) where value->>'role'=row_data.role;
   if public_item->>'path' is distinct from ('media/'||asset.id::text||'/v'||asset.current_version::text||'/'||row_data.role||case when row_data.mime_type='video/mp4' then '.mp4' else '.webp' end)
    or public_item->>'mimeType' is distinct from row_data.mime_type then raise insufficient_privilege; end if;
   update propit_ops.media_variants set bucket_id='propit-public-media',public_path=public_item->>'path',public_url=public_item->>'url'
     where id=row_data.id;
 end loop;
 update propit_ops.media_assets set publication_status='published',updated_at=now() where id=asset_key;
 perform propit_ops.publish_media_catalog(asset_key,actor);
end;
$$;

create function propit_ops.media_archive(asset_key uuid,reason_text text)
returns void language plpgsql security definer set search_path='' as $$
declare actor uuid := propit_ops.require_permission('media.review');
declare asset propit_ops.media_assets;
begin
 select * into strict asset from propit_ops.media_assets where id=asset_key for update;
 if asset.review_status='archived' or length(btrim(reason_text))<4 then raise invalid_parameter_value; end if;
 if asset.publication_status='published' or exists(select 1 from propit_ops.media_links l join propit_ops.properties p on l.target_type='property' and p.id=l.target_id
   where l.asset_id=asset_key and p.status='published') then raise check_violation using message='Remove the asset from the published catalogue before archiving it.'; end if;
 update propit_ops.media_assets set review_status='archived',publication_status='archived',archived_at=now(),updated_at=now() where id=asset_key;
 insert into propit_ops.media_reviews(asset_id,version,reviewer_id,decision,reason) values(asset_key,asset.current_version,actor,'archived',reason_text);
end;
$$;

create function propit_ops.document_location(asset_key uuid,actor uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare asset propit_ops.media_assets;
declare role_name text;
declare result jsonb;
begin
 perform propit_ops.require_permission('documents.read');
 select role into role_name from propit_ops.staff_assignments where user_id=actor and suspended_at is null;
 select * into strict asset from propit_ops.media_assets where id=asset_key and category in ('verification_document','business_document','supporting_document') and archived_at is null;
 if not propit_ops.media_can_access(asset.organization_id,actor,role_name) then raise insufficient_privilege; end if;
 select jsonb_build_object('bucket',v.bucket_id,'path',v.object_path,'mimeType',v.mime_type) into strict result
 from propit_ops.document_records d join propit_ops.document_versions dv on dv.document_id=d.id
 join propit_ops.media_versions v on v.id=dv.media_version_id where d.asset_id=asset_key order by v.version desc limit 1;
 insert into propit_ops.document_access_events(document_id,actor_id,action) select id,actor,'download' from propit_ops.document_records where asset_id=asset_key;
 return result;
end;
$$;

create function public.admin_media_workspace(workspace text,filters jsonb) returns jsonb
language sql stable security invoker set search_path='' as $$ select propit_ops.media_workspace(workspace,filters); $$;
create function public.admin_media_options() returns jsonb language sql stable security invoker set search_path='' as $$ select propit_ops.media_options(); $$;
create function public.admin_media_upload_start(fields jsonb) returns jsonb language sql security invoker set search_path='' as $$ select propit_ops.media_upload_start(fields); $$;
create function public.admin_media_review(asset_key uuid,operation text,expected_version integer,reason_text text) returns void
language sql security invoker set search_path='' as $$ select propit_ops.media_review(asset_key,operation,expected_version,reason_text); $$;
create function public.admin_media_link(asset_key uuid,target_kind text,target_key uuid,link_role text,display_position integer) returns void
language sql security invoker set search_path='' as $$ select propit_ops.media_link(asset_key,target_kind,target_key,link_role,display_position); $$;
create function public.admin_media_location(asset_key uuid) returns jsonb
language sql security invoker set search_path='' as $$ select propit_ops.media_asset_location(asset_key,auth.uid()); $$;
create function public.admin_media_document_location(asset_key uuid) returns jsonb
language sql security invoker set search_path='' as $$ select propit_ops.document_location(asset_key,auth.uid()); $$;
create function public.admin_media_archive(asset_key uuid,reason_text text) returns void
language sql security invoker set search_path='' as $$ select propit_ops.media_archive(asset_key,reason_text); $$;
create function public.admin_media_upload_complete(session_key uuid,actor uuid,verified jsonb) returns uuid
language sql security definer set search_path='' as $$ select propit_ops.media_upload_complete(session_key,actor,verified); $$;
create function public.admin_media_upload_failed(session_key uuid,actor uuid) returns void
language sql security definer set search_path='' as $$ select propit_ops.media_upload_failed(session_key,actor); $$;
create function public.admin_media_publish_prepare(asset_key uuid) returns jsonb
language sql security definer set search_path='' as $$ select propit_ops.media_publish_prepare(asset_key); $$;
create function public.admin_media_publish_complete(asset_key uuid,actor uuid,public_variants jsonb) returns void
language sql security definer set search_path='' as $$ select propit_ops.media_publish_complete(asset_key,actor,public_variants); $$;

revoke all on function propit_ops.media_can_access(uuid,uuid,text),propit_ops.media_workspace(text,jsonb),propit_ops.media_options(),
 propit_ops.media_upload_start(jsonb),propit_ops.media_upload_complete(uuid,uuid,jsonb),propit_ops.media_upload_failed(uuid,uuid),
 propit_ops.media_review(uuid,text,integer,text),propit_ops.media_link(uuid,text,uuid,text,integer),propit_ops.media_asset_location(uuid,uuid),
 propit_ops.media_publish_prepare(uuid),propit_ops.publish_media_catalog(uuid,uuid),propit_ops.media_publish_complete(uuid,uuid,jsonb),
 propit_ops.media_archive(uuid,text),propit_ops.document_location(uuid,uuid),
 public.admin_media_workspace(text,jsonb),public.admin_media_options(),public.admin_media_upload_start(jsonb),public.admin_media_review(uuid,text,integer,text),
 public.admin_media_link(uuid,text,uuid,text,integer),public.admin_media_location(uuid),public.admin_media_document_location(uuid),public.admin_media_archive(uuid,text),
 public.admin_media_upload_complete(uuid,uuid,jsonb),public.admin_media_upload_failed(uuid,uuid),public.admin_media_publish_prepare(uuid),public.admin_media_publish_complete(uuid,uuid,jsonb)
 from public,anon,authenticated,service_role;
grant execute on function propit_ops.media_workspace(text,jsonb),propit_ops.media_options(),propit_ops.media_upload_start(jsonb),
 propit_ops.media_review(uuid,text,integer,text),propit_ops.media_link(uuid,text,uuid,text,integer),propit_ops.media_asset_location(uuid,uuid),
 propit_ops.media_archive(uuid,text),propit_ops.document_location(uuid,uuid),
 public.admin_media_workspace(text,jsonb),public.admin_media_options(),public.admin_media_upload_start(jsonb),public.admin_media_review(uuid,text,integer,text),
 public.admin_media_link(uuid,text,uuid,text,integer),public.admin_media_location(uuid),public.admin_media_document_location(uuid),public.admin_media_archive(uuid,text),
 public.admin_media_publish_prepare(uuid)
 to authenticated;
grant execute on function propit_ops.media_upload_complete(uuid,uuid,jsonb),propit_ops.media_upload_failed(uuid,uuid),
 propit_ops.media_publish_complete(uuid,uuid,jsonb),propit_ops.publish_media_catalog(uuid,uuid),
 public.admin_media_upload_complete(uuid,uuid,jsonb),public.admin_media_upload_failed(uuid,uuid),public.admin_media_publish_prepare(uuid),public.admin_media_publish_complete(uuid,uuid,jsonb)
 to service_role;

commit;
