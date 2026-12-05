begin;

-- A working replacement is versioned beside the live version. The published
-- pointer changes only after review and successful public object publication.
alter table propit_ops.media_assets
  add column room_tag text not null default '' check(length(room_tag)<=80),
  add column published_version integer;
update propit_ops.media_assets set published_version=current_version
  where publication_status='published' and published_version is null;
alter table propit_ops.media_assets add constraint media_assets_published_version_check
  check (published_version is null or published_version>0);
alter table propit_ops.media_versions
  add column original_filename text not null default '',
  add column caption text not null default '',
  add column alt_text text not null default '',
  add column room_tag text not null default '',
  add column source_reference text not null default '',
  add column usage_rights text not null default '';
update propit_ops.media_versions mv set original_filename=a.original_filename,caption=a.caption,alt_text=a.alt_text,room_tag=a.room_tag,
  source_reference=a.source_reference,usage_rights=a.usage_rights from propit_ops.media_assets a
  where mv.asset_id=a.id and mv.version=a.current_version;

alter table propit_ops.upload_sessions add column target_asset_id uuid references propit_ops.media_assets(id);
alter table propit_ops.upload_sessions add column room_tag text not null default '' check(length(room_tag)<=80);
alter table propit_ops.media_variants drop constraint media_variants_bucket_id_check;
alter table propit_ops.media_variants add constraint media_variants_bucket_id_check
  check(bucket_id in ('propit-media-incoming','propit-private-documents','propit-public-media'));
alter table propit_ops.media_reviews drop constraint media_reviews_decision_check;
alter table propit_ops.media_reviews add constraint media_reviews_decision_check
  check(decision in ('pending','approved','changes_requested','rejected','archived','restored'));

update storage.buckets set allowed_mime_types=array['image/webp','video/mp4','application/pdf']
  where id='propit-public-media';

create function propit_ops.media_replace_upload_start(asset_key uuid,fields jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid := propit_ops.require_permission('media.write');
declare asset propit_ops.media_assets;
declare session_key uuid := gen_random_uuid();
declare file_type text := fields->>'mimeType';
declare file_bytes bigint := (fields->>'size')::bigint;
declare path text;
begin
  select * into strict asset from propit_ops.media_assets where id=asset_key for update;
  if asset.archived_at is not null or asset.category in ('verification_document','business_document','supporting_document')
    or asset.category is distinct from fields->>'category' then raise insufficient_privilege; end if;
  if not propit_ops.media_can_access(asset.organization_id,actor,(select role from propit_ops.staff_assignments where user_id=actor and suspended_at is null)) then raise insufficient_privilege; end if;
  if file_bytes not between 1 and 20971520 or fields->>'filename' is null or length(fields->>'filename') not between 1 and 255 then raise invalid_parameter_value; end if;
  if file_type not in ('image/jpeg','image/png','image/webp','image/avif','video/mp4','application/pdf') then raise invalid_parameter_value; end if;
  if file_type='application/pdf' and asset.category not in ('floor_plan','master_plan','brochure') then raise invalid_parameter_value; end if;
  if file_type='video/mp4' and asset.category<>'property_video' then raise invalid_parameter_value; end if;
  if file_type like 'image/%' and asset.classification not in ('photograph','developer_render','conceptual_illustration') then raise invalid_parameter_value; end if;
  path:='incoming/'||actor::text||'/'||session_key::text||'/original';
  insert into propit_ops.upload_sessions(id,organization_id,created_by,category,classification,original_filename,expected_mime,expected_size,
    bucket_id,object_path,caption,alt_text,room_tag,source_reference,usage_rights,status,expires_at,target_asset_id)
  values(session_key,asset.organization_id,actor,asset.category,asset.classification,btrim(fields->>'filename'),file_type,file_bytes,
    'propit-media-incoming',path,coalesce(btrim(fields->>'caption'),asset.caption),coalesce(btrim(fields->>'altText'),asset.alt_text),
    coalesce(nullif(btrim(fields->>'roomTag'),''),asset.room_tag),coalesce(btrim(fields->>'sourceReference'),asset.source_reference),
    coalesce(btrim(fields->>'usageRights'),asset.usage_rights),'authorized',now()+interval '15 minutes',asset.id);
  return jsonb_build_object('id',session_key,'bucket','propit-media-incoming','path',path,'expires_at',now()+interval '15 minutes');
end;
$$;

-- Keep the original migration immutable; extend upload completion only after
-- the lifecycle migration is applied, for approved public-facing PDF types.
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
    insert into propit_ops.document_records(asset_id,classification) values(asset_key,upload.category);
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

create function propit_ops.media_replace_upload_complete(session_key uuid,actor uuid,verified jsonb)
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
  if asset.archived_at is not null or not propit_ops.media_can_access(asset.organization_id,actor,(select role from propit_ops.staff_assignments where user_id=actor and suspended_at is null)) then raise insufficient_privilege; end if;
  select coalesce(max(version),0)+1 into next_version from propit_ops.media_versions where asset_id=asset.id;
  insert into propit_ops.media_versions(id,asset_id,version,bucket_id,object_path,mime_type,byte_size,checksum,uploaded_by,
    original_filename,caption,alt_text,room_tag,source_reference,usage_rights)
    values(version_key,asset.id,next_version,upload.bucket_id,upload.object_path,upload.expected_mime,upload.expected_size,verified->>'checksum',actor,
      upload.original_filename,upload.caption,upload.alt_text,upload.room_tag,upload.source_reference,upload.usage_rights);
  for variant in select value from jsonb_array_elements(coalesce(verified->'variants','[]')) loop
    if variant->>'bucket'<>'propit-media-incoming' or (variant->>'path') not like 'variants/'||session_key::text||'/%'
      or variant->>'role' not in ('thumbnail','card','gallery','video_poster')
      or (variant->>'checksum') !~ '^[a-f0-9]{64}$' or (variant->>'byteSize')::bigint<1 then raise invalid_parameter_value; end if;
    insert into propit_ops.media_variants(media_version_id,role,bucket_id,object_path,mime_type,width,height,byte_size,checksum)
      values(version_key,variant->>'role','propit-media-incoming',variant->>'path',variant->>'mimeType',
        nullif(variant->>'width','')::integer,nullif(variant->>'height','')::integer,(variant->>'byteSize')::bigint,variant->>'checksum');
  end loop;
  if not exists(select 1 from propit_ops.media_variants where media_version_id=version_key) then raise check_violation using message='A replacement must include at least one processed variant.'; end if;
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

create or replace function public.admin_media_upload_start(fields jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
  if nullif(fields->>'replaceAssetId','') is not null then
    return propit_ops.media_replace_upload_start((fields->>'replaceAssetId')::uuid,fields);
  end if;
  result:=propit_ops.media_upload_start(fields);
  update propit_ops.upload_sessions set room_tag=coalesce(btrim(fields->>'roomTag'),'') where id=(result->>'id')::uuid;
  return result;
end;
$$;

create or replace function public.admin_media_upload_complete(session_key uuid,actor uuid,verified jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
begin return propit_ops.media_replace_upload_complete(session_key,actor,verified); end;
$$;

create or replace function propit_ops.media_publish_prepare(asset_key uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor uuid := propit_ops.require_permission('media.publish');
declare asset propit_ops.media_assets;
begin
  select * into strict asset from propit_ops.media_assets where id=asset_key;
  if asset.review_status<>'approved' or asset.publication_status not in ('private','published') or asset.archived_at is not null
    or asset.category in ('verification_document','business_document','supporting_document') then raise insufficient_privilege; end if;
  if not exists(select 1 from propit_ops.media_variants v join propit_ops.media_versions mv on mv.id=v.media_version_id
    where mv.asset_id=asset.id and mv.version=asset.current_version) then raise check_violation using message='This asset has no publishable media variants.'; end if;
  return jsonb_build_object('asset_id',asset.id,'version',asset.current_version,'variants',coalesce((select jsonb_agg(jsonb_build_object('role',v.role,'path',v.object_path,'bucket',v.bucket_id,'mimeType',v.mime_type,'width',v.width,'height',v.height,'byteSize',v.byte_size))
    from propit_ops.media_versions mv join propit_ops.media_variants v on v.media_version_id=mv.id where mv.asset_id=asset.id and mv.version=asset.current_version),'[]'));
end;
$$;

create or replace function propit_ops.media_publish_complete(asset_key uuid,actor uuid,public_variants jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare asset propit_ops.media_assets;
declare row_data record;
declare public_item jsonb;
begin
  if not exists(select 1 from propit_ops.staff_assignments s join propit_ops.role_permissions rp on rp.role=s.role
    where s.user_id=actor and s.suspended_at is null and rp.permission='media.publish') then raise insufficient_privilege; end if;
  select * into strict asset from propit_ops.media_assets where id=asset_key for update;
  if asset.review_status<>'approved' or asset.publication_status not in ('private','published') or asset.archived_at is not null
    or asset.category in ('verification_document','business_document','supporting_document') then raise insufficient_privilege; end if;
  for row_data in select v.* from propit_ops.media_versions mv join propit_ops.media_variants v on v.media_version_id=mv.id
    where mv.asset_id=asset_key and mv.version=asset.current_version loop
    select value into strict public_item from jsonb_array_elements(public_variants) where value->>'role'=row_data.role;
    if public_item->>'path' is distinct from ('media/'||asset.id::text||'/v'||asset.current_version::text||'/'||row_data.role||
       case when row_data.mime_type='video/mp4' then '.mp4' when row_data.mime_type='application/pdf' then '.pdf' else '.webp' end)
      or public_item->>'mimeType' is distinct from row_data.mime_type then raise insufficient_privilege; end if;
    update propit_ops.media_variants set bucket_id='propit-public-media',public_path=public_item->>'path',public_url=public_item->>'url'
      where id=row_data.id;
  end loop;
  update propit_ops.media_assets set publication_status='published',published_version=current_version,updated_at=now() where id=asset_key;
  perform propit_ops.publish_media_catalog(asset_key,actor);
end;
$$;

create or replace function propit_ops.replace_public_property(record propit_ops.properties, withdraw boolean, actor uuid)
returns void language plpgsql security invoker set search_path='' as $$
declare snapshot jsonb; next_id uuid; public_project jsonb; projection jsonb; listings jsonb;
  public_id text := 'propit-' || record.id; unit_floor integer; approved_images jsonb;
begin
  perform pg_advisory_xact_lock(hashtext('propit-catalog-publish'));
  select payload into strict snapshot from public.catalog_snapshots where city_slug='hyderabad' and published;
  if jsonb_typeof(snapshot->'properties') is distinct from 'array' then raise invalid_parameter_value; end if;
  select coalesce(jsonb_agg(p order by ordinal),'[]') into listings from jsonb_array_elements(snapshot->'properties') with ordinality as entries(p,ordinal) where p->>'id' is distinct from public_id;
  if withdraw and listings=snapshot->'properties' then return; end if;
  if not withdraw then
    select p into strict public_project from propit_ops.projects j join propit_ops.developers d on d.id=j.developer_id
      cross join lateral jsonb_array_elements(snapshot->'projects') p cross join lateral jsonb_array_elements(snapshot->'developers') b
      where j.id=record.project_id and j.status='approved' and d.status='approved' and lower(p->>'name')=lower(j.name) and lower(b->>'name')=lower(d.name) and b->>'id'=p->>'developerId';
    if jsonb_array_length(listings)>=20000 then raise check_violation; end if;
    select f.floor_number into unit_floor from propit_ops.project_units u join propit_ops.project_floors f on f.id=u.floor_id where u.id=record.unit_id;
    select coalesce(jsonb_agg(jsonb_build_object('url',v.public_url,'roomTag',coalesce(nullif(mv.room_tag,''),a.category),'caption',mv.caption,'alt',mv.alt_text,'width',v.width,'height',v.height,'classification',a.classification,'assetId',a.id,'version',a.published_version)
      order by l.display_order,l.created_at),'[]') into approved_images
    from propit_ops.media_links l join propit_ops.media_assets a on a.id=l.asset_id and a.publication_status='published' and a.published_version is not null and a.archived_at is null
    join propit_ops.media_versions mv on mv.asset_id=a.id and mv.version=a.published_version
    join propit_ops.media_variants v on v.media_version_id=mv.id and v.role='gallery' and v.public_url is not null
    where l.target_type='property' and l.target_id=record.id and a.mime_type like 'image/%';
    projection:=jsonb_build_object('id',public_id,'slug',public_id,'projectId',public_project->>'id','localityId',public_project->>'localityId',
      'floorPlanUrl',(select v.public_url from propit_ops.media_links l join propit_ops.media_assets a on a.id=l.asset_id and a.publication_status='published' and a.archived_at is null
        join propit_ops.media_versions mv on mv.asset_id=a.id and mv.version=a.published_version join propit_ops.media_variants v on v.media_version_id=mv.id and v.role='gallery'
        where l.target_type='property' and l.target_id=record.id and l.role='floor_plan' and a.category='floor_plan' and a.mime_type='application/pdf'
        order by l.display_order,l.created_at limit 1),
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
  insert into public.catalog_snapshots(city_slug,payload,source_name,approved_by) values('hyderabad',jsonb_set(snapshot,'{properties}',listings),'PropIT staff publication with approved media',actor) returning id into next_id;
  perform public.publish_catalog(next_id);
end;
$$;

create function propit_ops.media_asset_detail(asset_key uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor uuid := auth.uid();
declare asset propit_ops.media_assets;
declare role_name text;
begin
  select role into role_name from propit_ops.staff_assignments where user_id=actor and suspended_at is null;
  select * into strict asset from propit_ops.media_assets where id=asset_key;
  perform propit_ops.require_permission(case when asset.category in ('verification_document','business_document','supporting_document') then 'documents.read' else 'media.read' end);
  if not propit_ops.media_can_access(asset.organization_id,actor,role_name) then raise insufficient_privilege; end if;
  return jsonb_build_object(
    'asset',jsonb_build_object('id',asset.id,'category',asset.category,'classification',asset.classification,'filename',asset.original_filename,
      'mimeType',asset.mime_type,'byteSize',asset.byte_size,'width',asset.width,'height',asset.height,'caption',asset.caption,'altText',asset.alt_text,
      'sourceReference',asset.source_reference,'usageRights',asset.usage_rights,'currentVersion',asset.current_version,'publishedVersion',asset.published_version,
      'reviewStatus',asset.review_status,'publicationStatus',asset.publication_status,'uploadedBy',asset.uploaded_by),
    'versions',coalesce((select jsonb_agg(jsonb_build_object('version',mv.version,'mimeType',mv.mime_type,'byteSize',mv.byte_size,'checksum',mv.checksum,
      'filename',mv.original_filename,'caption',mv.caption,'altText',mv.alt_text,'roomTag',mv.room_tag,'sourceReference',mv.source_reference,'usageRights',mv.usage_rights,
      'uploadedBy',mv.uploaded_by,'createdAt',mv.created_at,'published',mv.version=asset.published_version,
      'variants',(select coalesce(jsonb_agg(jsonb_build_object('role',v.role,'mimeType',v.mime_type,'width',v.width,'height',v.height,'publicUrl',v.public_url)
        order by v.role),'[]') from propit_ops.media_variants v where v.media_version_id=mv.id)) order by mv.version desc)
      from propit_ops.media_versions mv where mv.asset_id=asset.id),'[]'),
    'reviews',coalesce((select jsonb_agg(jsonb_build_object('version',r.version,'decision',r.decision,'reason',r.reason,'reviewer',r.reviewer_id,'createdAt',r.created_at) order by r.id desc)
      from propit_ops.media_reviews r where r.asset_id=asset.id),'[]'));
end;
$$;

create function propit_ops.media_restore(asset_key uuid,reason_text text)
returns void language plpgsql security definer set search_path='' as $$
declare actor uuid := propit_ops.require_permission('media.review');
declare asset propit_ops.media_assets;
begin
  select * into strict asset from propit_ops.media_assets where id=asset_key for update;
  if asset.archived_at is null or asset.publication_status='published' or length(btrim(reason_text))<4 then raise invalid_parameter_value; end if;
  if not propit_ops.media_can_access(asset.organization_id,actor,(select role from propit_ops.staff_assignments where user_id=actor and suspended_at is null)) then raise insufficient_privilege; end if;
  update propit_ops.media_assets set archived_at=null,publication_status='private',review_status='changes_requested',updated_at=now() where id=asset_key;
  insert into propit_ops.media_reviews(asset_id,version,reviewer_id,decision,reason) values(asset_key,asset.current_version,actor,'restored',reason_text);
end;
$$;

create function public.admin_media_detail(asset_key uuid) returns jsonb
language sql security definer set search_path='' as $$ select propit_ops.media_asset_detail(asset_key); $$;
create or replace function public.admin_media_workspace(workspace text,filters jsonb) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
  result:=propit_ops.media_workspace(workspace,filters);
  return jsonb_set(result,'{records}',coalesce((select jsonb_agg(item||jsonb_build_object('room_tag',a.room_tag))
    from jsonb_array_elements(coalesce(result->'records','[]'::jsonb)) item
    join propit_ops.media_assets a on a.id=(item->>'id')::uuid),'[]'::jsonb),true);
end;
$$;
create function public.admin_media_restore(asset_key uuid,reason_text text) returns void
language sql security definer set search_path='' as $$ select propit_ops.media_restore(asset_key,reason_text); $$;

revoke all on function propit_ops.media_replace_upload_start(uuid,jsonb),propit_ops.media_replace_upload_complete(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function propit_ops.media_replace_upload_start(uuid,jsonb) to authenticated;
grant execute on function propit_ops.media_replace_upload_complete(uuid,uuid,jsonb) to service_role;
revoke all on function propit_ops.media_asset_detail(uuid),propit_ops.media_restore(uuid,text),public.admin_media_detail(uuid),public.admin_media_workspace(text,jsonb),public.admin_media_restore(uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.admin_media_detail(uuid),public.admin_media_workspace(text,jsonb),public.admin_media_restore(uuid,text) to authenticated;
revoke all on function public.admin_media_upload_start(jsonb),public.admin_media_upload_complete(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.admin_media_upload_start(jsonb) to authenticated;
grant execute on function public.admin_media_upload_complete(uuid,uuid,jsonb) to service_role;

commit;
