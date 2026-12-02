import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { revalidateTag } from 'next/cache'
import { requireAdmin } from '@/lib/auth/require-admin'
import { SITE_IMAGES_TAG } from '@/lib/site-images'

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!

// `expire: 0`: the next visit waits for the saved image; 'max' would show the old one once more.
const refreshSiteImages = () => revalidateTag(SITE_IMAGES_TAG, { expire: 0 })

export async function POST(request: NextRequest) {
  try {
    const denied = await requireAdmin()
    if (denied) return denied

    const supabase = createClient(supabaseUrl, supabaseServiceKey)

    const formData = await request.formData()
    const file = formData.get('file') as File
    const imageKey = formData.get('key') as string

    if (!file || !imageKey) {
      return NextResponse.json(
        { error: 'Missing file or key' },
        { status: 400 }
      )
    }

    // Validate file type
    const allowedTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/gif']
    if (!allowedTypes.includes(file.type)) {
      return NextResponse.json(
        { error: 'Invalid file type. Allowed: JPEG, PNG, WebP, GIF' },
        { status: 400 }
      )
    }

    // Max file size: 5MB
    const maxSize = 5 * 1024 * 1024
    if (file.size > maxSize) {
      return NextResponse.json(
        { error: 'File too large. Maximum size: 5MB' },
        { status: 400 }
      )
    }

    // Generate unique filename
    const extension = file.name.split('.').pop() || 'jpg'
    const timestamp = Date.now()
    const filename = `site-images/${imageKey}_${timestamp}.${extension}`

    // Convert file to buffer
    const arrayBuffer = await file.arrayBuffer()
    const buffer = Buffer.from(arrayBuffer)

    // Upload to Supabase Storage
    const { error: uploadError } = await supabase.storage
      .from('images')
      .upload(filename, buffer, {
        contentType: file.type,
        upsert: true
      })

    if (uploadError) {
      console.error('Upload error:', uploadError)
      return NextResponse.json(
        { error: `Upload failed: ${uploadError.message}` },
        { status: 500 }
      )
    }

    // Get public URL
    const { data: urlData } = supabase.storage
      .from('images')
      .getPublicUrl(filename)

    const publicUrl = urlData.publicUrl

    // Update the site_images row for this key, when it has one. Gift card and
    // membership settings keep their image in their own table: they upload
    // here only to store the file and get its address back, so a key with no
    // row is not a failure.
    const { data: updateData, error: updateError } = await supabase
      .from('site_images')
      .update({ image_url: publicUrl })
      .eq('key', imageKey)
      .select()
      .maybeSingle()

    if (updateError) {
      console.error('Database update error:', updateError)
      return NextResponse.json(
        { error: `Database update failed: ${updateError.message}` },
        { status: 500 }
      )
    }

    if (updateData) refreshSiteImages()
    return NextResponse.json({
      data: updateData,
      url: publicUrl
    })
  } catch (error) {
    console.error('Upload handler error:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}
