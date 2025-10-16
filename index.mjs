import { S3Client, PutObjectCommand, GetObjectCommand, ListObjectsV2Command, HeadObjectCommand } from '@aws-sdk/client-s3';
import { TranslateClient, TranslateTextCommand } from '@aws-sdk/client-translate';
import { PollyClient, SynthesizeSpeechCommand } from '@aws-sdk/client-polly';
import { ComprehendClient, DetectKeyPhrasesCommand } from '@aws-sdk/client-comprehend';

// Client Initializations
const s3Client = new S3Client({ region: 'ap-south-1' });
const translateClient = new TranslateClient({ region: 'ap-south-1' });
const pollyClient = new PollyClient({ region: 'ap-south-1' });
const comprehendClient = new ComprehendClient({ region: 'ap-south-1' });

const bucketName = 'smart-class-uploads-yuvraj'; 

export const handler = async (event) => {
    console.log('Event received:', JSON.stringify(event, null, 2));
    
    if (event.httpMethod === 'OPTIONS') {
        return {
            statusCode: 200,
            headers: {
                'Access-Control-Allow-Origin': '*',
                'Access-Control-Allow-Headers': 'Content-Type',
                'Access-Control-Allow-Methods': 'POST, OPTIONS'
            },
            body: JSON.stringify({ message: 'CORS preflight' })
        };
    }
    
    try {
        let body;
        if (event.body) {
            body = typeof event.body === 'string' ? JSON.parse(event.body) : event.body;
        } else {
            body = event;
        }
        
        console.log('Parsed body:', JSON.stringify(body, null, 2));
        
        if (body.action) {
            switch (body.action) {
                case 'get-or-create-lesson':
                    return await getOrCreateLesson(body);
                case 'list-lessons':
                    return await listLessons(body.targetLanguage, body.subject);
                case 'get-file':
                    return await getFile(body);
                case 'get-audio-url':
                    return await getAudioUrl(body);
                default:
                    throw new Error(`Unknown action: ${body.action}`);
            }
        }
        
        if (body.fileName && body.fileContent) {
            return await uploadFile(body);
        }
        
        throw new Error('Invalid request: missing action or file data');
        
    } catch (error) {
        console.error('Handler error:', error);
        return {
            statusCode: 500,
            headers: {
                'Access-Control-Allow-Origin': '*',
                'Access-Control-Allow-Headers': 'Content-Type',
                'Access-Control-Allow-Methods': 'POST, OPTIONS'
            },
            body: JSON.stringify({
                error: error.message,
                details: 'Check CloudWatch logs for more information'
            })
        };
    }
};

async function uploadFile(body) {
    const { fileName, fileContent, subject = 'general' } = body;
    try {
        const decodedContent = Buffer.from(fileContent, 'base64').toString('utf-8');
        const uploadCommand = new PutObjectCommand({
            Bucket: bucketName,
            Key: `${subject}/${fileName}`,
            Body: Buffer.from(decodedContent, 'utf-8'),
            ContentType: 'text/plain'
        });
        await s3Client.send(uploadCommand);
        return { statusCode: 200, headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify({ message: 'File uploaded successfully', fileName: fileName })};
    } catch (error) {
        console.error('Upload error:', error);
        throw new Error(`Upload failed: ${error.message}`);
    }
}

async function getOrCreateLesson(body) {
    const { targetLanguage = 'en', subject = 'general' } = body;
    console.log(`=== Starting getOrCreateLesson for subject: ${subject}, language: ${targetLanguage} ===`);
    try {
        const listCommand = new ListObjectsV2Command({ Bucket: bucketName, Prefix: `${subject}/`, MaxKeys: 100 });
        const listResponse = await s3Client.send(listCommand);
        
        if (!listResponse.Contents || listResponse.Contents.length === 0) {
            return { statusCode: 200, headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify({ message: 'No lessons found', lessons: [] })};
        }
        
        const originalFiles = listResponse.Contents.filter(obj => 
            obj.Key.endsWith('.txt') && 
            !obj.Key.match(/-[a-z]{2}\.txt$/)
        );
        
        
        if (targetLanguage === 'en') {
            return await listLessons(targetLanguage, subject);
        }
        
        for (const originalFile of originalFiles) {
            const originalFileName = originalFile.Key.replace(`${subject}/`, '');
            const translatedKey = `${subject}/${originalFileName.replace('.txt', `-${targetLanguage}.txt`)}`;
            
            try {
                await s3Client.send(new HeadObjectCommand({ Bucket: bucketName, Key: translatedKey }));
            } catch (error) {
                if (error.name === 'NotFound') {
                    console.log(`Creating translation: ${originalFileName} -> ${targetLanguage} in subject ${subject}`);
                    await createTranslation(originalFileName, targetLanguage, subject);
                } else {
                    console.error('Error checking translation:', error);
                }
            }
        }
        return await listLessons(targetLanguage, subject);
    } catch (error) {
        console.error('Error in getOrCreateLesson:', error);
        return { statusCode: 500, headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify({ error: `Failed to get or create lessons: ${error.message}` })};
    }
}

async function createTranslation(originalFileName, targetLanguage, subject) {
    try {
        console.log(`Translating lesson and title for: ${originalFileName}`);
        
        const getCommand = new GetObjectCommand({ Bucket: bucketName, Key: `${subject}/${originalFileName}` });
        const response = await s3Client.send(getCommand);
        const content = await response.Body.transformToString();
        
        const originalTitle = content.match(/Title:\s*(.+)/)?.[1].trim() || "Untitled Lesson";
        const originalText = content.match(/Transcript:\s*(.+)/s)?.[1].trim() || "Content not found.";

        const titleResponse = await translateClient.send(new TranslateTextCommand({
            Text: originalTitle, SourceLanguageCode: 'en', TargetLanguageCode: targetLanguage
        }));
        const translatedTitle = titleResponse.TranslatedText;

        const textResponse = await translateClient.send(new TranslateTextCommand({
            Text: originalText, SourceLanguageCode: 'en', TargetLanguageCode: targetLanguage
        }));
        const translatedText = textResponse.TranslatedText;

        let translatedKeywordsContent = '';
        const keyPhrasesCommand = new DetectKeyPhrasesCommand({ Text: translatedText, LanguageCode: targetLanguage });
        const keyPhrasesResult = await comprehendClient.send(keyPhrasesCommand);
        if (keyPhrasesResult.KeyPhrases && keyPhrasesResult.KeyPhrases.length > 0) {
            const translatedPhrases = keyPhrasesResult.KeyPhrases.slice(0, 5).map(p => p.Text);
            translatedKeywordsContent = '\n\n---KEYWORDS---\n' + translatedPhrases.join('\n');
        }
        
        const pollyVoices = { 
            'es': { voiceId: 'Miguel', languageCode: 'es-ES' },
            'hi': { voiceId: 'Aditi', languageCode: 'hi-IN' },
            'fr': { voiceId: 'Mathieu', languageCode: 'fr-FR' },
            'de': { voiceId: 'Hans', languageCode: 'de-DE' },
            'nl': { voiceId: 'Ruben', languageCode: 'nl-NL' }
         };
        
        const pollyCommand = new SynthesizeSpeechCommand({
            Text: translatedText,
            OutputFormat: 'mp3',
            VoiceId: pollyVoices[targetLanguage].voiceId,
            LanguageCode: pollyVoices[targetLanguage].languageCode
       });
        const pollyResponse = await pollyClient.send(pollyCommand);
        const audioBuffer = Buffer.from(await pollyResponse.AudioStream.transformToByteArray());

        const finalContentForFile = `Title: ${translatedTitle}\n\n` +
                                  `Translation:\n${translatedText}` +
                                  `${translatedKeywordsContent}`;
        
        const translatedTextFileName = originalFileName.replace('.txt', `-${targetLanguage}.txt`);
        await s3Client.send(new PutObjectCommand({
            Bucket: bucketName,
            Key: `${subject}/${translatedTextFileName}`,
            Body: Buffer.from(finalContentForFile, 'utf-8'),
            ContentType: 'text/plain'
        }));
        
        const translatedAudioFileName = originalFileName.replace('.txt', `-${targetLanguage}.mp3`);
        await s3Client.send(new PutObjectCommand({
            Bucket: bucketName,
            Key: `${subject}/${translatedAudioFileName}`,
            Body: audioBuffer,
            ContentType: 'audio/mpeg'
        }));

    } catch (error) {
        console.error(`Error in translation and analysis workflow for ${targetLanguage} in ${subject}:`, error);
        throw error;
    }
}


async function listLessons(targetLanguage = 'en', subject = 'general') {
    try {
        const listCommand = new ListObjectsV2Command({
            Bucket: bucketName,
            Prefix: `${subject}/`,
            MaxKeys: 100
        });;
        const listResponse = await s3Client.send(listCommand);
        
        if (!listResponse.Contents || listResponse.Contents.length === 0) {
            return { statusCode: 200, headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify({ message: 'No lessons found', lessons: [] })};
       }
       
       let lessonFiles;
       if (targetLanguage === 'en') {
           lessonFiles = listResponse.Contents.filter(obj => obj.Key.endsWith('.txt') && !obj.Key.match(/-[a-z]{2}\.txt$/));
       } else {
           lessonFiles = listResponse.Contents.filter(obj => obj.Key.endsWith(`-${targetLanguage}.txt`));
       }
        
        const lessons = [];
        for (const file of lessonFiles) {
            const response = await s3Client.send(new GetObjectCommand({ Bucket: bucketName, Key: file.Key }));
            const content = await response.Body.transformToString();
            const fileName = file.Key.replace(`${subject}/`, '');

            const lessonTitle = content.match(/Title:\s*(.+)/)?.[1].trim() || "Untitled Lesson";

            let mainText = content;
            let keywords = [];
            if (content.includes('---KEYWORDS---')) {
                const parts = content.split('---KEYWORDS---');
                mainText = parts[0].split('Translation:\n')[1]?.trim() || '';
                keywords = parts[1].trim().split('\n').filter(k => k);
            } else {
                 mainText = content.split('Translation:\n')[1]?.trim() || content;
            }
            
            lessons.push({
                lessonName: lessonTitle, 
                date: new Date(file.LastModified).toLocaleDateString(),
                translatedText: mainText.substring(0, 150),
                textFile: fileName,
                audioFile: fileName.replace('.txt', '.mp3'),
                keyPhrases: keywords
            });
        }
        
        return {
            statusCode: 200,
            headers: { 'Access-Control-Allow-Origin': '*' },
            body: JSON.stringify({ message: `Found ${lessons.length} lessons`, lessons: lessons })
        };
    } catch (error) {
        console.error('Error in listLessons:', error);
        return { statusCode: 500, headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify({ error: `Failed to list lessons: ${error.message}` })};
    }
}


async function getFile(body) {
    const { fileName, subject = 'general' } = body;
    try {
        const getCommand = new GetObjectCommand({ Bucket: bucketName, Key: `${subject}/${fileName}` });
        const response = await s3Client.send(getCommand);
        const content = await response.Body.transformToString();
        return {
            statusCode: 200,
            headers: { 'Access-Control-Allow-Origin': '*' },
            body: JSON.stringify({ content: content, fileName: fileName })
        };
    } catch (error) {
        return {
            statusCode: 404,
            headers: { 'Access-Control-Allow-Origin': '*' },
            body: JSON.stringify({ error: `File not found: ${fileName}`, debug: error.message })
        };
    }
}

async function getAudioUrl(body) {
    const { fileName, subject = 'general' } = body;
    try {
        const getCommand = new GetObjectCommand({ Bucket: bucketName, Key: `${subject}/${fileName}` });
        const response = await s3Client.send(getCommand);
        const audioBuffer = await response.Body.transformToByteArray();
        const base64Audio = Buffer.from(audioBuffer).toString('base64');
        return {
            statusCode: 200,
            headers: { 'Access-Control-Allow-Origin': '*' },
            body: JSON.stringify({ audioData: base64Audio, fileName: fileName })
        };
    } catch (error) {
        return {
            statusCode: 404,
            headers: { 'Access-Control-Allow-Origin': '*' },
            body: JSON.stringify({ error: `Audio file not found: ${fileName}`, debug: error.message })
        };
    }
}
