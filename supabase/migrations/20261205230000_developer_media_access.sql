begin;

alter table propit_ops.upload_sessions
  add column developer_upload boolean not null default false,
  add column expected_asset_version integer,
  add column document_expiry date;

create function propit_ops.developer_media_target_allowed(actor uuid, org_key uuid, target_kind text, target_key uuid, permission_key text)
returns boolean language sql stable set search_path='' as $$
  select exists (
    select 1 from propit_ops.organizations o join propit_ops.developers d on d.id=o.developer_id
    join propit_ops.organization_members m on m.organization_id=o.id and m.user_id=actor
    left join propit_ops.properties listing on target_kind='property' and listing.id=target_key and listing.status<>'archived'
    left join propit_ops.projects p on p.id=case when target_kind='project' then target_key else listing.project_id end
    where o.id=org_key and d.status='approved' and m.suspended_at is null and m.revoked_at is null
      and permission_key=any(propit_ops.developer_role_permissions(m.role))
      and ((target_kind='developer' and target_key=d.id and m.project_ids is null)
        or (target_kind in ('project','property') and p.developer_id=d.id and p.status<>'archived'
          and (m.project_ids is null or p.id=any(m.project_ids))))
  );
$$;

create function propit_ops.guard_developer_upload_completion()
returns trigger language plpgsql set search_path='' as $$
begin
  if old.developer_upload and new.status='completed' then
    perform 1 from propit_ops.organizations where id=old.organization_id for update;
    if not propit_ops.developer_media_target_allowed(old.created_by,old.organization_id,old.target_type,old.target_id,
      case when old.category in ('verification_document','business_document','supporting_document')
        then 'documents.submit' else 'media.submit' end)
      then raise insufficient_privilege; end if;
  end if;
  return new;
end;
$$;
create trigger guard_developer_upload_completion before update of status on propit_ops.upload_sessions
  for each row execute function propit_ops.guard_developer_upload_completion();

create or replace function propit_ops.media_upload_start_scoped(fields jsonb,developer_org uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid;
declare replacement propit_ops.media_assets;
declare replacement_key uuid:=case when developer_org is not null then nullif(fields->>'replaceAssetId','')::uuid end;
declare expected_version integer:=nullif(fields->>'expectedVersion','')::integer;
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
  actor:=case when developer_org is null then propit_ops.require_permission('media.write') else auth.uid() end;
  if actor is null or category_name is null or class_name is null or file_bytes is null or file_type is null or fields->>'filename' is null
    then raise invalid_parameter_value; end if;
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
  if private_doc and developer_org is null then perform propit_ops.require_permission('documents.read'); end if;
  if target_kind is not null and (target_kind not in ('property','project','developer') or target_key is null) then raise invalid_parameter_value; end if;
  if target_kind='property' then
    select o.id into org from propit_ops.properties r join propit_ops.projects p on p.id=r.project_id
      join propit_ops.organizations o on o.developer_id=p.developer_id where r.id=target_key;
    if not found then raise foreign_key_violation; end if;
  elsif target_kind='project' then
    select o.id into org from propit_ops.projects p join propit_ops.organizations o on o.developer_id=p.developer_id where p.id=target_key and (p.status='approved' or (developer_org is not null and p.status<>'archived'));
    if not found then raise foreign_key_violation; end if;
  elsif target_kind='developer' then
    select o.id into org from propit_ops.organizations o join propit_ops.developers d on d.id=o.developer_id where d.id=target_key and d.status='approved';
    if not found then raise foreign_key_violation; end if;
  end if;
  if developer_org is null and org is not null and not propit_ops.media_can_access(org,actor,(select role from propit_ops.staff_assignments where user_id=actor)) then raise insufficient_privilege; end if;
  if developer_org is not null then
    if org is distinct from developer_org
      or not propit_ops.developer_media_target_allowed(actor,developer_org,target_kind,target_key,
        case when private_doc then 'documents.submit' else 'media.submit' end)
      or category_name='locality_photo'
      or (category_name in ('developer_logo','developer_cover','business_document') and target_kind<>'developer')
      or (category_name='property_photo' and target_kind<>'property')
      or (not private_doc and category_name not in ('developer_logo','developer_cover') and target_kind='developer')
      or (private_doc and target_kind not in ('project','developer')) then raise insufficient_privilege; end if;
    perform pg_advisory_xact_lock(hashtextextended(actor::text,179));
    if (select count(*) from propit_ops.upload_sessions where created_by=actor and developer_upload
        and created_at>now()-interval '1 hour')>=20 then raise too_many_connections; end if;
    if replacement_key is not null then
      select * into strict replacement from propit_ops.media_assets where id=replacement_key for update;
      if replacement.organization_id is distinct from developer_org or replacement.category<>category_name
        or replacement.current_version is distinct from expected_version or replacement.archived_at is not null
        or not exists(select 1 from propit_ops.media_links where asset_id=replacement.id and target_type=target_kind and target_id=target_key)
        or exists(select 1 from propit_ops.media_links where asset_id=replacement.id
          and (target_type<>target_kind or target_id<>target_key)) then raise insufficient_privilege; end if;
    end if;
  end if;
  if private_doc and target_kind is null then raise invalid_parameter_value; end if;
  if (select count(*) from propit_ops.upload_sessions where created_by=actor and created_at>now()-interval '1 hour' and status='authorized')>=100 then raise too_many_connections; end if;
  bucket_name := case when private_doc or file_type='application/pdf' then 'propit-private-documents' else 'propit-media-incoming' end;
  storage_path := case when private_doc then 'documents/' else 'incoming/' end||actor::text||'/'||session_key::text||'/original';
  insert into propit_ops.upload_sessions(id,organization_id,created_by,category,classification,original_filename,expected_mime,expected_size,
    bucket_id,object_path,target_type,target_id,link_role,display_order,caption,alt_text,source_reference,usage_rights,expires_at,developer_upload,target_asset_id,expected_asset_version,document_expiry)
  values(session_key,org,actor,category_name,class_name,btrim(fields->>'filename'),file_type,file_bytes,bucket_name,storage_path,
    target_kind,target_key,coalesce(fields->>'role','gallery'),coalesce((fields->>'order')::integer,0),
    coalesce(btrim(fields->>'caption'),''),coalesce(btrim(fields->>'altText'),''),coalesce(btrim(fields->>'sourceReference'),''),
    coalesce(btrim(fields->>'usageRights'),''),now()+interval '15 minutes',
    developer_org is not null,replacement_key,expected_version,case when private_doc then nullif(fields->>'expiryDate','')::date end);
  return jsonb_build_object('id',session_key,'bucket',bucket_name,'path',storage_path,'expires_at',now()+interval '15 minutes');
end;
$$;

create or replace function propit_ops.media_upload_complete(session_key uuid, actor uuid, verified jsonb)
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
  if upload.expected_mime like 'image/%' and ((verified->>'width')::integer not between 1 and 50000 or (verified->>'height')::integer not between 1 and 50000) then raise invalid_parameter_value; end if;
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
    if (upload.bucket_id<>'propit-media-incoming' and not (upload.bucket_id='propit-private-documents'
        and upload.expected_mime='application/pdf' and upload.category in ('floor_plan','master_plan','brochure')))
      or variant->>'bucket'<>upload.bucket_id
      or ((variant->>'path') not like 'variants/'||session_key::text||'/%'
        and not (upload.bucket_id='propit-private-documents' and upload.expected_mime='application/pdf'
          and upload.category in ('floor_plan','master_plan','brochure') and variant->>'path'=upload.object_path))
      or variant->>'role' not in ('thumbnail','card','gallery','video_poster') then raise invalid_parameter_value; end if;
    insert into propit_ops.media_variants(media_version_id,role,bucket_id,object_path,mime_type,width,height,byte_size,checksum)
    values(version_key,variant->>'role',upload.bucket_id,variant->>'path',variant->>'mimeType',
      nullif(variant->>'width','')::integer,nullif(variant->>'height','')::integer,(variant->>'byteSize')::bigint,variant->>'checksum');
  end loop;
  if upload.category in ('verification_document','business_document','supporting_document') then
    insert into propit_ops.document_records(asset_id,classification,expiry_date) values(asset_key,upload.category,upload.document_expiry);
    insert into propit_ops.document_versions(document_id,media_version_id) select id,version_key from propit_ops.document_records where asset_id=asset_key;
  end if;
  if upload.target_type is not null then
    insert into propit_ops.media_links(asset_id,target_type,target_id,role,display_order,created_by)
    values(asset_key,upload.target_type,upload.target_id,upload.link_role,upload.display_order,actor);
  end if;
  insert into propit_ops.media_processing_jobs(asset_id,version,status) values(asset_key,1,'succeeded');
  insert into propit_ops.media_reviews(asset_id,version,reviewer_id,decision,reason)
    values(asset_key,1,actor,'pending','Uploaded; awaiting independent review.');
  update propit_ops.upload_sessions set status='completed' where id=session_key;
  return asset_key;
end;
$$;

create or replace function propit_ops.media_replace_upload_complete(session_key uuid,actor uuid,verified jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare upload propit_ops.upload_sessions;
declare asset propit_ops.media_assets;
declare version_key uuid := gen_random_uuid();
declare next_version integer;
declare variant jsonb;
declare completed_asset uuid;
begin
  select * into strict upload from propit_ops.upload_sessions where id=session_key for update;
  if upload.target_asset_id is null then
    completed_asset:=propit_ops.media_upload_complete(session_key,actor,verified);
    update propit_ops.media_assets set room_tag=upload.room_tag where id=completed_asset;
    update propit_ops.media_versions set room_tag=upload.room_tag where asset_id=completed_asset and version=1;
    return completed_asset;
  end if;
  if upload.created_by<>actor or upload.status<>'authorized' or upload.expires_at<=now()
    or verified->>'mimeType' is distinct from upload.expected_mime or (verified->>'byteSize')::bigint is distinct from upload.expected_size
    or (verified->>'checksum') !~ '^[a-f0-9]{64}$' then raise insufficient_privilege; end if;
  if upload.expected_mime like 'image/%' and ((verified->>'width')::integer not between 1 and 50000 or (verified->>'height')::integer not between 1 and 50000) then raise invalid_parameter_value; end if;
  select * into strict asset from propit_ops.media_assets where id=upload.target_asset_id for update;
  if asset.archived_at is not null or (upload.developer_upload and (
    asset.organization_id is distinct from upload.organization_id or asset.current_version is distinct from upload.expected_asset_version
    or not exists(select 1 from propit_ops.media_links l where l.asset_id=asset.id and l.target_type=upload.target_type and l.target_id=upload.target_id)
    or exists(select 1 from propit_ops.media_links l where l.asset_id=asset.id and (l.target_type<>upload.target_type or l.target_id<>upload.target_id))
  )) or (not upload.developer_upload and not propit_ops.media_can_access(asset.organization_id,actor,
    (select role from propit_ops.staff_assignments where user_id=actor and suspended_at is null)))
    then raise insufficient_privilege; end if;
  select coalesce(max(version),0)+1 into next_version from propit_ops.media_versions where asset_id=asset.id;
  insert into propit_ops.media_versions(id,asset_id,version,bucket_id,object_path,mime_type,byte_size,checksum,uploaded_by,
    original_filename,caption,alt_text,room_tag,source_reference,usage_rights)
    values(version_key,asset.id,next_version,upload.bucket_id,upload.object_path,upload.expected_mime,upload.expected_size,verified->>'checksum',actor,
      upload.original_filename,upload.caption,upload.alt_text,upload.room_tag,upload.source_reference,upload.usage_rights);
  for variant in select value from jsonb_array_elements(coalesce(verified->'variants','[]')) loop
    if variant->>'bucket' is distinct from upload.bucket_id
      or (upload.bucket_id='propit-private-documents' and (upload.category not in ('floor_plan','master_plan','brochure')
        or variant->>'path' is distinct from upload.object_path))
      or (upload.bucket_id='propit-media-incoming' and (variant->>'path') not like 'variants/'||session_key::text||'/%')
      or variant->>'role' not in ('thumbnail','card','gallery','video_poster')
      or (variant->>'checksum') !~ '^[a-f0-9]{64}$' or (variant->>'byteSize')::bigint<1 then raise invalid_parameter_value; end if;
    insert into propit_ops.media_variants(media_version_id,role,bucket_id,object_path,mime_type,width,height,byte_size,checksum)
      values(version_key,variant->>'role',upload.bucket_id,variant->>'path',variant->>'mimeType',
        nullif(variant->>'width','')::integer,nullif(variant->>'height','')::integer,(variant->>'byteSize')::bigint,variant->>'checksum');
  end loop;
  if upload.category in ('verification_document','business_document','supporting_document') then
    update propit_ops.document_records set expiry_date=upload.document_expiry,authenticity='not_assessed' where asset_id=asset.id;
    insert into propit_ops.document_versions(document_id,media_version_id)
      select id,version_key from propit_ops.document_records where asset_id=asset.id;
  elsif not exists(select 1 from propit_ops.media_variants where media_version_id=version_key) then raise check_violation using message='A replacement must include at least one processed variant.'; end if;
  update propit_ops.media_assets set current_version=next_version,original_filename=upload.original_filename,mime_type=upload.expected_mime,
    byte_size=upload.expected_size,checksum=verified->>'checksum',width=nullif(verified->>'width','')::integer,height=nullif(verified->>'height','')::integer,
    caption=upload.caption,alt_text=upload.alt_text,room_tag=upload.room_tag,source_reference=upload.source_reference,usage_rights=upload.usage_rights,
    uploaded_by=actor,processing_status='ready',review_status='pending_review',updated_at=now() where id=asset.id;
  insert into propit_ops.media_processing_jobs(asset_id,version,status) values(asset.id,next_version,'succeeded');
  insert into propit_ops.media_reviews(asset_id,version,reviewer_id,decision,reason)
    values(asset.id,next_version,actor,'pending','Replacement uploaded; awaiting independent review.');
  update propit_ops.upload_sessions set status='completed' where id=session_key;
  return asset.id;
end;
$$;

create or replace function propit_ops.media_upload_start(fields jsonb)
returns jsonb language sql security definer set search_path='' as $$
  select propit_ops.media_upload_start_scoped(fields,null);
$$;

create function propit_ops.developer_media_upload_start(org_id uuid, fields jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if org_id is null then raise insufficient_privilege; end if;
  return propit_ops.media_upload_start_scoped(fields,org_id);
end;
$$;

create function propit_ops.developer_media_workspace(org_id uuid, target_kind text, target_key uuid, documents boolean)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=auth.uid();
begin
  if not propit_ops.developer_media_target_allowed(actor,org_id,target_kind,target_key,
    case when documents then 'documents.submit' else 'media.submit' end) then raise insufficient_privilege; end if;
  return jsonb_build_object('assets',coalesce((
    select jsonb_agg(to_jsonb(entry) order by entry.created_at desc) from (
      select a.id,a.category,a.original_filename,a.review_status,a.publication_status,a.current_version,a.published_version,
        a.created_at,doc.expiry_date,
        (select r.reason from propit_ops.media_reviews r where r.asset_id=a.id and r.version=a.current_version
          and r.decision='changes_requested' order by r.id desc limit 1) as correction,
        not exists(select 1 from propit_ops.media_links l where l.asset_id=a.id and
          (l.target_type<>target_kind or l.target_id<>target_key)) as can_replace,
        (select coalesce(jsonb_agg(jsonb_build_object('version',v.version,'createdAt',v.created_at) order by v.version desc),'[]')
          from propit_ops.media_versions v where v.asset_id=a.id) as versions
      from propit_ops.media_assets a left join propit_ops.document_records doc on doc.asset_id=a.id
      where a.organization_id=org_id and a.archived_at is null
        and documents=(a.category in ('verification_document','business_document','supporting_document'))
        and exists(select 1 from propit_ops.media_links l where l.asset_id=a.id and l.target_type=target_kind and l.target_id=target_key)
      order by a.created_at desc,a.id limit 50
    ) entry
  ),'[]'));
end;
$$;

create function propit_ops.developer_media_location(org_id uuid, target_kind text, target_key uuid, asset_key uuid, version_key integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid();
declare asset propit_ops.media_assets;
declare version_row propit_ops.media_versions;
begin
  select * into strict asset from propit_ops.media_assets a where a.id=asset_key and a.organization_id=org_id and a.archived_at is null;
  if not propit_ops.developer_media_target_allowed(actor,org_id,target_kind,target_key,
    case when asset.category in ('verification_document','business_document','supporting_document') then 'documents.submit' else 'media.submit' end)
    or not exists(select 1 from propit_ops.media_links l where l.asset_id=asset.id and l.target_type=target_kind and l.target_id=target_key)
    then raise insufficient_privilege; end if;
  select * into strict version_row from propit_ops.media_versions v where v.asset_id=asset.id and v.version=coalesce(version_key,asset.current_version);
  insert into propit_ops.document_access_events(document_id,actor_id,action)
    select id,actor,'preview' from propit_ops.document_records where asset_id=asset_key;
  return jsonb_build_object('bucket',version_row.bucket_id,'path',version_row.object_path);
end;
$$;

create function propit_ops.notify_developer_media_review()
returns trigger language plpgsql set search_path='' as $$
declare project_key uuid;
declare asset propit_ops.media_assets;
begin
  if new.decision not in ('approved','changes_requested') then return new; end if;
  select * into asset from propit_ops.media_assets a where a.id=new.asset_id;
  if asset.organization_id is null then return new; end if;
  select case when l.target_type='project' then l.target_id else p.project_id end into project_key
  from propit_ops.media_links l left join propit_ops.properties p on l.target_type='property' and p.id=l.target_id
  where l.asset_id=asset.id order by l.created_at,l.id limit 1;
  insert into propit_ops.developer_notifications(recipient,organization_id,project_id,event)
    select m.user_id,m.organization_id,project_key,case when new.decision='approved' then 'media_approved'
      when asset.category in ('verification_document','business_document','supporting_document') then 'document_correction_requested'
      else 'media_correction_requested' end
    from propit_ops.organization_members m
    where m.organization_id=asset.organization_id and m.user_id=asset.uploaded_by and m.suspended_at is null and m.revoked_at is null
      and (m.project_ids is null or project_key=any(m.project_ids));
  return new;
end;
$$;
create trigger notify_developer_media_review after insert on propit_ops.media_reviews
  for each row execute function propit_ops.notify_developer_media_review();

create function public.developer_media_upload_start(org_id uuid, fields jsonb)
returns jsonb language sql security invoker set search_path='' as $$
  select propit_ops.developer_media_upload_start(org_id,fields);
$$;
create function public.developer_media_workspace(org_id uuid,target_kind text,target_key uuid,documents boolean)
returns jsonb language sql stable security invoker set search_path='' as $$
  select propit_ops.developer_media_workspace(org_id,target_kind,target_key,documents);
$$;
create function public.developer_media_location(org_id uuid,target_kind text,target_key uuid,asset_key uuid,version_key integer)
returns jsonb language sql security invoker set search_path='' as $$
  select propit_ops.developer_media_location(org_id,target_kind,target_key,asset_key,version_key);
$$;
revoke all on function propit_ops.developer_media_target_allowed(uuid,uuid,text,uuid,text),propit_ops.guard_developer_upload_completion(),
  propit_ops.media_upload_start_scoped(jsonb,uuid),propit_ops.notify_developer_media_review(),
  propit_ops.developer_media_upload_start(uuid,jsonb),public.developer_media_upload_start(uuid,jsonb),
  propit_ops.developer_media_workspace(uuid,text,uuid,boolean),public.developer_media_workspace(uuid,text,uuid,boolean),
  propit_ops.developer_media_location(uuid,text,uuid,uuid,integer),public.developer_media_location(uuid,text,uuid,uuid,integer)
  from public,anon,authenticated,service_role;
grant execute on function propit_ops.developer_media_upload_start(uuid,jsonb),public.developer_media_upload_start(uuid,jsonb),
  propit_ops.developer_media_workspace(uuid,text,uuid,boolean),public.developer_media_workspace(uuid,text,uuid,boolean),
  propit_ops.developer_media_location(uuid,text,uuid,uuid,integer),public.developer_media_location(uuid,text,uuid,uuid,integer)
  to authenticated;

-- A lost completion response must not cause the caller to delete a committed file.
create function public.admin_media_claim_upload_cleanup(session_key uuid,actor uuid)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  update propit_ops.upload_sessions set status='failed'
  where id=session_key and created_by=actor and status='authorized';
  return found;
end;
$$;
revoke all on function public.admin_media_claim_upload_cleanup(uuid,uuid) from public,anon,authenticated;
grant execute on function public.admin_media_claim_upload_cleanup(uuid,uuid) to service_role;

commit;
